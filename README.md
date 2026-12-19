# ChallanCheck

**AI reads, code decides, human approves.**

ChallanCheck helps warehouse and store clerks verify paper delivery challans against expected purchase orders in seconds. Instead of letting an LLM guess whether a shipment is correct, extraction and comparison are strictly separated: **in-browser OCR (`web/ocr.js` with grid-line removal + Tesseract.js) or Bedrock Vision only reads fields**, **deterministic Python (`checker.py`) flags every mismatch**, and **a human clerk edits, approves, and saves** the verified audit trail to Amazon DynamoDB with one-click CSV export.

Live Web App: **https://challancheck.amplify.app**

---

## Architecture

```mermaid
flowchart LR
  Clerk["Clerk Browser (Desktop / Mobile)<br/>Plain HTML, CSS, JS + web/ocr.js<br/>Grid-line removal + Tesseract.js + JPEG resize"]
  Amplify["AWS Amplify Hosting<br/>ap-southeast-2"]
  Lambda["AWS Lambda (Python 3.13)<br/>Function URL + CORS"]
  Bedrock["Amazon Bedrock Runtime<br/>Vision Extraction (when BEDROCK_MODEL_ID set)"]
  Parser["Printed-Text Fallback Parser<br/>parse_printed_challan_text()"]
  Checker["Pure-Python Checker<br/>checker.py (difflib >= 0.8)"]
  DDB["Amazon DynamoDB<br/>Table: challancheck (runId PK)<br/>Runs + 150/day atomic counter"]
  CW["Amazon CloudWatch Logs &amp; IAM<br/>Least-privilege role"]

  Amplify -->|serves static UI| Clerk
  Clerk -->|POST JSON check / save / history| Lambda
  Lambda -->|if BEDROCK_MODEL_ID + image| Bedrock
  Lambda -->|if Bedrock locked / text mode| Parser
  Bedrock --> Checker
  Parser --> Checker
  Lambda <-->|GetItem / PutItem / UpdateItem / Scan| DDB
  Lambda --> CW
```

---

## AWS Services & Region

All backend services run inside a single AWS region (**`ap-southeast-2` — Asia Pacific (Sydney)**) on the AWS Free Plan:

| Component | AWS Service | Configuration |
| :--- | :--- | :--- |
| **Frontend & OCR** | AWS Amplify Hosting | Plain HTML/CSS/JS + `web/ocr.js` (Tesseract.js + canvas grid cleanup) in `web/`, no build step |
| **API & Logic** | AWS Lambda (`challancheck-api`) | Python 3.13 (`arm64`), 512 MB RAM, 60 s timeout, Function URL CORS locked to Amplify origin |
| **Database** | Amazon DynamoDB (`challancheck`) | On-demand, partition key `runId` (String), stores `RUN-*` records and `USAGE#YYYY-MM-DD` daily cap (`150/day`) |
| **Security** | AWS IAM (`challancheck-lambda-role`) | Least-privilege inline policy: only `challancheck` table actions + `bedrock:InvokeModel` |
| **Monitoring** | Amazon CloudWatch &amp; AWS Budgets | Lambda logs + active `ChallanCheck-Budget` alert |
| **Vision AI (Optional)** | Amazon Bedrock | Ready via `BEDROCK_MODEL_ID` env var (`converse` API + 1 JSON retry). Currently using in-browser Tesseract.js OCR + Lambda parser because AWS Support (`Case 179752271700076`) placed a new-account age hold on Bedrock models |

---

## Checker Flags (Pure Python, No AI)

[`lambda/checker.py`](lambda/checker.py) compares extracted rows against [`lambda/expected_orders.json`](lambda/expected_orders.json) using `difflib.SequenceMatcher` (lowercase + trimmed, similarity ratio `>= 0.8`):

- `QTY_MISMATCH` — Delivered quantity differs from the expected purchase order.
- `MISSING_ITEM` — Expected item was not found on the challan.
- `EXTRA_ITEM` — Item on the challan does not belong to the expected order.
- `DUPLICATE_ROW` — Same item appears more than once.
- `TOTAL_MISMATCH` — Printed `stated_total_qty` does not equal the sum of extracted row quantities.
- `LOW_CONFIDENCE` — Extraction confidence was marked `low` so the clerk inspects that row closely.

---

## Sample Fake Challans (`samples/`)

| Sample | Order ID | Expected Flags | What It Tests |
| :--- | :--- | :--- | :--- |
| `challan_01` | `ORD-101` | *(none)* | Clean 4-item delivery |
| `challan_02` | `ORD-102` | `QTY_MISMATCH`, `LOW_CONFIDENCE` | Short quantity (`80` vs `100`) + low-confidence row |
| `challan_03` | `ORD-103` | `MISSING_ITEM`, `EXTRA_ITEM` | Wrong item substituted in delivery |
| `challan_04` | `ORD-104` | `DUPLICATE_ROW` | Same line billed twice |
| `challan_05` | `ORD-105` | `TOTAL_MISMATCH` | Fuzzy item match (`4 Socket` vs `4-Socket`) + wrong printed total |

---

## Run Locally & Deploy

### 1. Run the checker tests locally (macOS / Linux)
```bash
python3 lambda/checker.py
```
Expected output: all 5 sample JSONs print `[PASS]`.

### 2. Package & deploy Lambda (standard library + `boto3` only)
```bash
cd lambda
zip -j lambda_deploy.zip lambda_function.py checker.py expected_orders.json
```
Upload `lambda/lambda_deploy.zip` to AWS Lambda (`challancheck-api`) in `ap-southeast-2`, set environment variable `TABLE_NAME=challancheck` (and optionally `BEDROCK_MODEL_ID` once Bedrock is enabled on your AWS account).

### 3. Frontend
Push changes inside `web/` to `main`; AWS Amplify deploys automatically with `baseDirectory: web`.

---

## What Fought Back (and How We Solved It)

1. **New-account Bedrock lock (`Error 400: Operation not allowed`):** AWS denied Bedrock model access on our brand-new Free Plan account (`Case 179752271700076`, citing account age/billing history) and locked the account project to `ap-southeast-2`. We kept Bedrock Converse wired behind `BEDROCK_MODEL_ID` and added an in-browser photo reader (`web/ocr.js` with adaptive thresholding, table grid-line removal, and Tesseract.js) plus an OCR-tolerant Lambda parser so real photo upload works end-to-end on AWS.
2. **Lambda Reserved Concurrency limit:** Setting reserved concurrency to `2` failed with *"The unreserved account concurrency can't go below 100"* because new Free Plan accounts start with an account concurrency quota of `10`. We kept unreserved concurrency and enforced the `150` checks/day cap atomically in DynamoDB instead.
3. **Amplify CloudFront caching (`stale-while-revalidate=31536000`):** Browsers continued serving older CSS/JS right after deploys; adding explicit cache-busting query versions on `style.css` and `app.js` ensured instant updates.
4. **GitHub push privacy rejection (`GH007`):** GitHub blocked initial pushes containing a personal email; configuring the repo with GitHub's `users.noreply.github.com` address resolved it cleanly.
