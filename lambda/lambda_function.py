"""ChallanCheck AWS Lambda entrypoint: router, save, history, and daily quota."""

import base64
from datetime import datetime, timezone
from decimal import Decimal
import json
import os
import time
import uuid

import boto3
from boto3.dynamodb.conditions import Attr
from botocore.exceptions import ClientError

DAILY_CAP = 150
_DYNAMODB = None


def _get_table():
    """Return the DynamoDB Table resource for ChallanCheck."""
    global _DYNAMODB
    if _DYNAMODB is None:
        _DYNAMODB = boto3.resource("dynamodb")
    table_name = os.environ.get("TABLE_NAME", "challancheck")
    return _DYNAMODB.Table(table_name)


def _response(status_code: int, payload: dict) -> dict:
    """Return a JSON response without CORS headers (handled by Function URL)."""
    return {
        "statusCode": status_code,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(payload),
    }


def _parse_body(event: dict) -> dict:
    """Decode and parse the JSON body from a Lambda Function URL event."""
    raw_body = event.get("body") or ""
    if event.get("isBase64Encoded"):
        raw_body = base64.b64decode(raw_body).decode("utf-8")
    if not raw_body:
        return {}
    data = json.loads(raw_body)
    if not isinstance(data, dict):
        raise ValueError("Request body must be a JSON object.")
    return data


def _to_dynamo(value):
    """Recursively convert floats to Decimal for DynamoDB storage."""
    if isinstance(value, float):
        return Decimal(str(value))
    if isinstance(value, list):
        return [_to_dynamo(v) for v in value]
    if isinstance(value, dict):
        return {str(k): _to_dynamo(v) for k, v in value.items()}
    return value


def _from_dynamo(value):
    """Recursively convert DynamoDB Decimals back to int or float for JSON."""
    if isinstance(value, Decimal):
        return int(value) if value == int(value) else float(value)
    if isinstance(value, list):
        return [_from_dynamo(v) for v in value]
    if isinstance(value, dict):
        return {k: _from_dynamo(v) for k, v in value.items()}
    return value


def _consume_daily_quota(table) -> int:
    """Atomically increment today's check counter (max 150) and return usageLeft."""
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    counter_key = f"USAGE#{today}"
    try:
        res = table.update_item(
            Key={"runId": counter_key},
            UpdateExpression="ADD checksUsed :inc SET itemType = :t, usageDate = :d",
            ConditionExpression="attribute_not_exists(checksUsed) OR checksUsed < :cap",
            ExpressionAttributeValues={
                ":inc": 1,
                ":cap": DAILY_CAP,
                ":t": "USAGE",
                ":d": today,
            },
            ReturnValues="UPDATED_NEW",
        )
    except ClientError as err:
        if err.response["Error"]["Code"] == "ConditionalCheckFailedException":
            raise PermissionError(
                f"Daily limit of {DAILY_CAP} checks reached. Please try again tomorrow."
            ) from err
        raise
    used = int(res["Attributes"]["checksUsed"])
    return max(0, DAILY_CAP - used)


def _handle_save(body: dict) -> dict:
    """Validate an approved challan run and save it to DynamoDB."""
    order_id = str(body.get("orderId") or "").strip()
    approved_by = str(body.get("approvedBy") or "").strip()
    rows = body.get("rows")
    flags = body.get("flags")

    if not order_id:
        return _response(400, {"error": "Please select an Order ID before saving."})
    if not approved_by:
        return _response(400, {"error": "Please enter the approver name before saving."})
    if not isinstance(rows, list) or not isinstance(flags, list):
        return _response(400, {"error": "Rows and flags must both be lists."})

    now = datetime.now(timezone.utc)
    run_id = f"RUN-{int(time.time())}-{uuid.uuid4().hex[:6]}"
    item = {
        "runId": run_id,
        "itemType": "RUN",
        "createdAt": now.isoformat(),
        "orderId": order_id,
        "approvedBy": approved_by,
        "rows": _to_dynamo(rows),
        "flags": _to_dynamo(flags),
    }

    try:
        _get_table().put_item(Item=item)
    except ClientError:
        return _response(500, {"error": "Could not save run to DynamoDB."})

    return _response(200, {"runId": run_id})


def _handle_history() -> dict:
    """Return recent saved challan runs from DynamoDB, newest first."""
    try:
        res = _get_table().scan(FilterExpression=Attr("itemType").eq("RUN"))
        items = list(res.get("Items", []))
        while "LastEvaluatedKey" in res:
            res = _get_table().scan(
                FilterExpression=Attr("itemType").eq("RUN"),
                ExclusiveStartKey=res["LastEvaluatedKey"],
            )
            items.extend(res.get("Items", []))
    except ClientError:
        return _response(500, {"error": "Could not load history from DynamoDB."})

    runs = [_from_dynamo(item) for item in items]
    runs.sort(key=lambda r: r.get("createdAt", ""), reverse=True)
    return _response(200, {"runs": runs[:25]})


def lambda_handler(event, context):
    """Route incoming POST requests for ChallanCheck."""
    try:
        body = _parse_body(event)
    except (ValueError, UnicodeDecodeError):
        return _response(400, {"error": "Invalid JSON request body."})

    action = body.get("action")
    if action in ("hello", "ping"):
        return _response(
            200,
            {
                "ok": True,
                "message": "ChallanCheck Lambda is live!",
                "table": os.environ.get("TABLE_NAME", "challancheck"),
                "region": os.environ.get("AWS_REGION", "unknown"),
            },
        )
    if action == "save":
        return _handle_save(body)
    if action == "history":
        return _handle_history()
    if action == "check":
        return _response(
            501,
            {"error": "Extraction (M4) is not connected yet — waiting on Bedrock verification."},
        )

    return _response(400, {"error": f"Unknown action: {action}"})
