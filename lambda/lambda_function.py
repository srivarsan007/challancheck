"""ChallanCheck AWS Lambda entrypoint (M3 Hello Lambda)."""

import base64
import json
import os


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
    return json.loads(raw_body)


def lambda_handler(event, context):
    """Route incoming POST requests for ChallanCheck."""
    try:
        body = _parse_body(event)
    except (ValueError, UnicodeDecodeError):
        return _response(400, {"error": "Invalid JSON request body."})

    action = body.get("action", "hello")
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

    return _response(400, {"error": f"Unsupported action in M3: {action}"})
