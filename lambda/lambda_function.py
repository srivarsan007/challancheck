"""ChallanCheck AWS Lambda entrypoint: router, extraction, checker, save, history, and quota."""

import base64
from datetime import datetime, timezone
from decimal import Decimal
import json
import os
from pathlib import Path
import re
import time
import uuid

import boto3
from boto3.dynamodb.conditions import Attr
from botocore.exceptions import ClientError

import checker

DAILY_CAP = 150
VALID_DOC_TYPES = {"challan", "lorry_receipt", "unknown"}
VALID_CONFIDENCES = {"high", "medium", "low"}
EXTRACTION_PROMPT = (
    "Extract fields from this delivery challan image and return ONLY valid JSON matching:\n"
    '{"doc_type":"challan|lorry_receipt|unknown","doc_number":null,"date":null,"vendor":null,\n'
    ' "rows":[{"item":"","qty":null,"unit":null,"batch":null,"confidence":"high|medium|low"}],\n'
    ' "stated_total_qty":null,"notes":null}\n'
    "Rules: return ONLY JSON (no markdown); use null when unreadable; never guess or fix typos; "
    "set confidence honestly (high, medium, or low)."
)

_DYNAMODB = None
_BEDROCK = None
_ORDERS_CACHE = None


def _get_table():
    """Return the DynamoDB Table resource for ChallanCheck."""
    global _DYNAMODB
    if _DYNAMODB is None:
        _DYNAMODB = boto3.resource("dynamodb")
    table_name = os.environ.get("TABLE_NAME", "challancheck")
    return _DYNAMODB.Table(table_name)


def _get_bedrock():
    """Return the Bedrock Runtime client in the Lambda region."""
    global _BEDROCK
    if _BEDROCK is None:
        region = os.environ.get("AWS_REGION", "ap-southeast-2")
        _BEDROCK = boto3.client("bedrock-runtime", region_name=region)
    return _BEDROCK


def _load_expected_orders() -> dict:
    """Load expected purchase orders from expected_orders.json."""
    global _ORDERS_CACHE
    if _ORDERS_CACHE is None:
        orders_path = Path(__file__).resolve().parent / "expected_orders.json"
        _ORDERS_CACHE = json.loads(orders_path.read_text(encoding="utf-8"))
    return _ORDERS_CACHE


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


def _get_usage_left(table) -> int:
    """Read remaining checks for today without incrementing the counter."""
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    try:
        res = table.get_item(Key={"runId": f"USAGE#{today}"})
    except ClientError:
        return DAILY_CAP
    used = int((res.get("Item") or {}).get("checksUsed") or 0)
    return max(0, DAILY_CAP - used)


def _parse_optional_number(value):
    """Parse an integer or float if possible, else return None."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return int(value) if float(value).is_integer() else float(value)
    text = str(value).strip()
    if not text or text.lower() in {"null", "none", "n/a", "-"}:
        return None
    try:
        num = float(text)
    except ValueError:
        return None
    return int(num) if num.is_integer() else num


def validate_extraction(raw: dict) -> dict:
    """Normalize and validate an extraction dictionary against the ChallanCheck schema."""
    if not isinstance(raw, dict):
        raise ValueError("Extraction must be a JSON object.")
    rows_in = raw.get("rows")
    if not isinstance(rows_in, list):
        raise ValueError("Extraction must include a rows list.")

    doc_type = str(raw.get("doc_type") or "unknown").strip().lower()
    if doc_type not in VALID_DOC_TYPES:
        doc_type = "unknown"

    rows_out = []
    for row in rows_in:
        if not isinstance(row, dict):
            raise ValueError("Each row must be a JSON object.")
        conf = str(row.get("confidence") or "medium").strip().lower()
        if conf not in VALID_CONFIDENCES:
            conf = "medium"
        rows_out.append(
            {
                "item": str(row.get("item") or "").strip(),
                "qty": _parse_optional_number(row.get("qty")),
                "unit": (str(row.get("unit")).strip() if row.get("unit") is not None else None) or None,
                "batch": (str(row.get("batch")).strip() if row.get("batch") is not None else None) or None,
                "confidence": conf,
            }
        )

    return {
        "doc_type": doc_type,
        "doc_number": raw.get("doc_number") or None,
        "date": raw.get("date") or None,
        "vendor": raw.get("vendor") or None,
        "rows": rows_out,
        "stated_total_qty": _parse_optional_number(raw.get("stated_total_qty")),
        "notes": raw.get("notes") or None,
    }


def _strip_code_fences(text: str) -> str:
    """Remove optional markdown code fences around JSON output."""
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    return cleaned.strip()


def _extract_with_bedrock(image_base64: str, media_type: str, model_id: str) -> dict:
    """Call Amazon Bedrock Converse with the challan image and retry once on bad JSON."""
    fmt = media_type.split("/")[-1].lower()
    if fmt == "jpg":
        fmt = "jpeg"
    if fmt not in {"jpeg", "png", "webp", "gif"}:
        fmt = "jpeg"

    image_bytes = base64.b64decode(image_base64)
    messages = [
        {
            "role": "user",
            "content": [
                {"image": {"format": fmt, "source": {"bytes": image_bytes}}},
                {"text": EXTRACTION_PROMPT},
            ],
        }
    ]

    client = _get_bedrock()
    last_err = None
    for attempt in range(2):
        res = client.converse(
            modelId=model_id,
            messages=messages,
            inferenceConfig={"temperature": 0, "maxTokens": 1500},
        )
        parts = res.get("output", {}).get("message", {}).get("content", [])
        raw_text = "".join(p.get("text", "") for p in parts if "text" in p)
        try:
            parsed = json.loads(_strip_code_fences(raw_text))
            return validate_extraction(parsed)
        except (ValueError, json.JSONDecodeError) as err:
            last_err = err
            if attempt == 0:
                messages.append({"role": "assistant", "content": [{"text": raw_text or "{}"}]})
                messages.append(
                    {
                        "role": "user",
                        "content": [{"text": "Your previous reply was not valid JSON. Return ONLY valid JSON."}],
                    }
                )
    raise ValueError(f"Model returned unreadable JSON twice: {last_err}")


def parse_printed_challan_text(raw_text: str) -> dict:
    """Parse pasted printed/OCR challan text into the standard extraction schema."""
    text = (raw_text or "").strip()
    if not text:
        raise ValueError("Please paste printed challan text or enable Bedrock vision.")

    # Allow raw JSON directly if pasted
    if text.startswith("{"):
        return validate_extraction(json.loads(text))

    doc_type = "lorry_receipt" if "lorry receipt" in text.lower() else "challan"
    doc_number = None
    date_val = None
    vendor = None
    stated_total_qty = None
    notes = None
    rows = []

    for raw_line in text.splitlines():
        line = raw_line.strip().strip("|").strip()  # OCR may wrap table rows in | borders
        if not line:
            continue
        low = line.lower()

        if low.startswith(("challan no", "doc no", "lr no", "document no")):
            # OCR often puts "Challan No: X  Date: Y" on one line, so read each field separately
            m_no = re.search(r"(?:challan|doc|lr|document)\s*no\.?\s*:\s*(\S+)", line, re.I)
            m_dt = re.search(r"date\s*:\s*(\S+)", line, re.I)
            doc_number = m_no.group(1) if m_no else doc_number
            date_val = m_dt.group(1) if m_dt else date_val
            continue
        if low.startswith("date:"):
            date_val = line.split(":", 1)[1].strip() or None
            continue
        if low.startswith("vendor:"):
            vendor = line.split(":", 1)[1].strip() or None
            continue
        if low.startswith(("total quantity:", "total qty:", "total:")):
            stated_total_qty = _parse_optional_number(line.split(":", 1)[1])
            continue
        if low.startswith("notes:"):
            notes = line.split(":", 1)[1].strip() or None
            continue
        if low.startswith(("item description", "item|", "item,", "#")):
            continue

        parts = [p.strip() for p in re.split(r"\s*\|\s*|\t+", line)] if ("|" in line or "\t" in line) else None
        if parts is None and "," in line and len(line.split(",")) >= 2:
            # Split CSV-style line while keeping commas inside parentheses intact if simple
            parts = [p.strip() for p in line.split(",")]
        if parts is None:
            match = re.match(
                r"^(.+?)\s{2,}(\d+(?:\.\d+)?)\s*(?:([A-Za-z]+))?(?:\s+([A-Za-z0-9-]+))?$",
                line,
            )
            if match:
                parts = [match.group(1), match.group(2), match.group(3) or "", match.group(4) or ""]

        if parts and len(parts) >= 2:
            item_name = parts[0]
            qty = _parse_optional_number(parts[1])
            if not item_name or qty is None:
                continue
            unit = parts[2] if len(parts) > 2 and parts[2] else None
            batch = parts[3] if len(parts) > 3 and parts[3] else None
            conf_raw = parts[4].lower() if len(parts) > 4 and parts[4] else "high"
            conf = conf_raw if conf_raw in VALID_CONFIDENCES else "high"
            rows.append(
                {
                    "item": item_name,
                    "qty": qty,
                    "unit": unit,
                    "batch": batch,
                    "confidence": conf,
                }
            )

    if not rows:
        raise ValueError(
            "Could not find item rows in the challan text. Use lines like: Item Name | Qty | Unit | Batch"
        )

    return validate_extraction(
        {
            "doc_type": doc_type,
            "doc_number": doc_number,
            "date": date_val,
            "vendor": vendor,
            "rows": rows,
            "stated_total_qty": stated_total_qty,
            "notes": notes,
        }
    )


def _handle_check(body: dict) -> dict:
    """Extract challan data (Bedrock vision or printed-text fallback) and run checker.py."""
    order_id = str(body.get("orderId") or "").strip()
    orders = _load_expected_orders()
    if order_id not in orders:
        return _response(400, {"error": f"Unknown Order ID: {order_id or 'missing'}."})

    image_base64 = str(body.get("imageBase64") or "").strip()
    media_type = str(body.get("mediaType") or "image/jpeg").strip()
    raw_text = str(body.get("rawText") or "").strip()
    model_id = os.environ.get("BEDROCK_MODEL_ID", "").strip()

    if not raw_text and not (model_id and image_base64):
        return _response(
            400,
            {
                "error": (
                    "No readable text yet. Upload a clear photo and wait for the text to appear, "
                    "or paste the challan text, then click Check Challan."
                )
            },
        )

    if image_base64 and len(image_base64) > 5_500_000:
        return _response(400, {"error": "Image is too large even after resize. Please pick a smaller photo."})

    table = _get_table()
    try:
        usage_left = _consume_daily_quota(table)
    except PermissionError as err:
        return _response(429, {"error": str(err)})
    except ClientError:
        return _response(500, {"error": "Could not update daily usage counter in DynamoDB."})

    extraction = None
    if model_id and image_base64:
        try:
            extraction = _extract_with_bedrock(image_base64, media_type, model_id)
        except ClientError as err:
            if not raw_text:
                code = err.response.get("Error", {}).get("Code", "BedrockError")
                return _response(
                    502,
                    {"error": f"Bedrock could not process this image ({code}). Paste printed challan text as backup."},
                )
        except ValueError as err:
            if not raw_text:
                return _response(422, {"error": str(err)})

    if extraction is None:
        try:
            extraction = parse_printed_challan_text(raw_text)
        except (ValueError, json.JSONDecodeError) as err:
            return _response(400, {"error": str(err)})

    flags = checker.check_challan(extraction, orders[order_id])
    return _response(
        200,
        {
            "extraction": extraction,
            "flags": flags,
            "usageLeft": usage_left,
            "mode": (
                "bedrock" if (model_id and image_base64 and not raw_text)
                else "photo_ocr" if str(body.get("source") or "") == "ocr"
                else "printed_text"
            ),
        },
    )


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
    table = _get_table()
    try:
        res = table.scan(FilterExpression=Attr("itemType").eq("RUN"))
        items = list(res.get("Items", []))
        while "LastEvaluatedKey" in res:
            res = table.scan(
                FilterExpression=Attr("itemType").eq("RUN"),
                ExclusiveStartKey=res["LastEvaluatedKey"],
            )
            items.extend(res.get("Items", []))
    except ClientError:
        return _response(500, {"error": "Could not load history from DynamoDB."})

    runs = [_from_dynamo(item) for item in items]
    runs.sort(key=lambda r: r.get("createdAt", ""), reverse=True)
    return _response(200, {"runs": runs[:25], "usageLeft": _get_usage_left(table)})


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
                "bedrockConfigured": bool(os.environ.get("BEDROCK_MODEL_ID", "").strip()),
            },
        )
    if action == "check":
        return _handle_check(body)
    if action == "save":
        return _handle_save(body)
    if action == "history":
        return _handle_history()

    return _response(400, {"error": f"Unknown action: {action}"})
