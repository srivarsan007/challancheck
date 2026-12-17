"""Pure-Python delivery challan comparison logic (no AI, standard library only)."""

from difflib import SequenceMatcher
import json
from pathlib import Path

MATCH_THRESHOLD = 0.8


def normalize_text(value) -> str:
    """Lowercase, trim, and collapse whitespace for item name comparison."""
    return " ".join(str(value or "").strip().lower().split())


def _to_number(value):
    """Parse numeric quantity cleanly; return None if missing or non-numeric."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    try:
        return float(str(value).strip())
    except ValueError:
        return None


def _best_expected_match(norm_item: str, expected_items: list[dict]) -> int | None:
    """Return index of best expected item with difflib ratio >= 0.8, else None."""
    if not norm_item:
        return None
    best_idx = None
    best_ratio = 0.0
    for idx, exp in enumerate(expected_items):
        exp_norm = normalize_text(exp.get("item"))
        if not exp_norm:
            continue
        ratio = SequenceMatcher(None, norm_item, exp_norm).ratio()
        if ratio >= MATCH_THRESHOLD and ratio > best_ratio:
            best_ratio = ratio
            best_idx = idx
    return best_idx


def _matches_any_seen(norm_item: str, seen_items: list[str]) -> bool:
    """Return True if norm_item matches any earlier unmatched item name."""
    if not norm_item:
        return False
    return any(
        SequenceMatcher(None, norm_item, prev).ratio() >= MATCH_THRESHOLD
        for prev in seen_items
    )


def check_challan(extraction: dict, expected_order: dict) -> list[dict]:
    """Compare extracted challan rows against expected_order and return flags."""
    flags: list[dict] = []
    rows = extraction.get("rows") or []
    expected_items = expected_order.get("items") or []

    matched_expected: set[int] = set()
    seen_unmatched: list[str] = []
    row_qty_sum = 0.0
    all_qtys_numeric = True

    for row_idx, row in enumerate(rows):
        item_name = str(row.get("item") or "").strip()
        norm_item = normalize_text(item_name)
        confidence = normalize_text(row.get("confidence"))
        qty = _to_number(row.get("qty"))

        if confidence == "low":
            flags.append(
                {
                    "code": "LOW_CONFIDENCE",
                    "rowIndex": row_idx,
                    "item": item_name,
                    "message": f"Low OCR/extraction confidence on row {row_idx + 1}.",
                }
            )

        if qty is None:
            all_qtys_numeric = False
        else:
            row_qty_sum += qty

        exp_idx = _best_expected_match(norm_item, expected_items)
        if exp_idx is None:
            if _matches_any_seen(norm_item, seen_unmatched):
                flags.append(
                    {
                        "code": "DUPLICATE_ROW",
                        "rowIndex": row_idx,
                        "item": item_name,
                        "message": f"Duplicate row for '{item_name}'.",
                    }
                )
            else:
                seen_unmatched.append(norm_item)
                flags.append(
                    {
                        "code": "EXTRA_ITEM",
                        "rowIndex": row_idx,
                        "item": item_name,
                        "message": f"Unexpected item '{item_name}' not in order.",
                    }
                )
            continue

        if exp_idx in matched_expected:
            flags.append(
                {
                    "code": "DUPLICATE_ROW",
                    "rowIndex": row_idx,
                    "item": item_name,
                    "message": f"Duplicate row matching '{expected_items[exp_idx]['item']}'.",
                }
            )
            continue

        matched_expected.add(exp_idx)
        exp_qty = _to_number(expected_items[exp_idx].get("qty"))
        if qty is None or exp_qty is None or abs(qty - exp_qty) > 1e-6:
            flags.append(
                {
                    "code": "QTY_MISMATCH",
                    "rowIndex": row_idx,
                    "item": item_name,
                    "message": f"Expected qty {exp_qty:g} for '{expected_items[exp_idx]['item']}', got {row.get('qty')}.",
                }
            )

    for exp_idx, exp in enumerate(expected_items):
        if exp_idx not in matched_expected:
            flags.append(
                {
                    "code": "MISSING_ITEM",
                    "rowIndex": None,
                    "item": exp.get("item", ""),
                    "message": f"Missing expected item '{exp.get('item', '')}' (expected qty {exp.get('qty')}).",
                }
            )

    stated_total = _to_number(extraction.get("stated_total_qty"))
    if stated_total is not None and all_qtys_numeric and abs(stated_total - row_qty_sum) > 1e-6:
        flags.append(
            {
                "code": "TOTAL_MISMATCH",
                "rowIndex": None,
                "item": None,
                "message": f"Stated total {stated_total:g} does not match row sum {row_qty_sum:g}.",
            }
        )

    return flags


def _run_local_samples() -> int:
    """Verify checker against all sample answer keys in ../samples."""
    base = Path(__file__).resolve().parent.parent
    orders = json.loads((base / "lambda" / "expected_orders.json").read_text())
    sample_files = sorted((base / "samples").glob("challan_*.json"))
    failures = 0

    for sample_path in sample_files:
        data = json.loads(sample_path.read_text())
        order = orders[data["orderId"]]
        actual_flags = check_challan(data["extraction"], order)
        actual_codes = sorted(f["code"] for f in actual_flags)
        expected_codes = sorted(data["expectedFlags"])
        ok = actual_codes == expected_codes
        status = "PASS" if ok else "FAIL"
        print(f"[{status}] {sample_path.name}: expected={expected_codes} actual={actual_codes}")
        if not ok:
            failures += 1
    return failures


if __name__ == "__main__":
    raise SystemExit(1 if _run_local_samples() else 0)
