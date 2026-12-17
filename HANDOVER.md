# ChallanCheck: Agent Handover (read fully before doing anything)

## Who you are helping
Srivarsan: 2nd-year CS student. Strong in Python and SQL. A beginner at AWS and cloud. MacBook (Apple Silicon, macOS), living in a college hostel with an unreliable network and power. Free tools only. Windows-style instructions are useless to him; give macOS commands.
Event: Winter Hacks, 17–20 Dec 2026. Submission = public GitHub repo + demo video of at most 3 minutes (must show AWS) + writeup. All work must start after the event clock. Never rewrite or backdate git history.

## Your teaching rules
- Before each step, say in 2–4 plain sentences what you are about to do and why. Define every new term the first time.
- Work on ONE milestone at a time. At each CHECKPOINT, stop and wait for him to confirm.
- For AWS console actions, give exact numbered clicks, what he should see afterwards, and what to do if the screen looks different.
- Commands: say what each command does. Never run destructive commands (delete, force push, reset --hard) without asking.
- If he asks a "why" question, answer in at most 6 lines, then continue.

## Usage-limit rules (important: the quota is limited and weekly)
- Use Fast mode for single-file edits, boilerplate and small fixes. Use Planning mode only for: M2 model choice, M4 extraction prompt design, M5 checker design.
- Do not re-read the whole repo each turn. Open only the files needed. Keep few files open.
- Do not retry a failed command more than twice. Read the error, explain it, change approach.
- Do not add features, tests, docs or refactors that are not in this file.
- Edit several files in one pass when they belong to the same step.
- Keep summaries to 10 lines or fewer. Do not repeat this file back.
- If he says quota is low, write the current state to `PROGRESS.md` (done, next step, open problems) in under 20 lines and stop.

## Hard rules
- Fake data only. Never real company documents or personal data. The AWS Free plan is not for sensitive data.
- No secrets in the repo (no keys, no passwords). Use Lambda environment variables.
- Free plan services only: Amplify, Lambda, DynamoDB, Bedrock, CloudWatch, IAM. Do NOT use Textract (Paid plan only), SageMaker, EC2, RDS or anything not listed.
- Bedrock: no cross-Region or global inference profiles (not supported on the Free plan). Use a model that can be called directly in one region. Keep Lambda, DynamoDB and Bedrock in the same region.
- Lambda: Python, standard library plus boto3 only (boto3 is already in Lambda). No pip packages, so deploying is just a zip.
- Frontend: plain HTML, CSS and JavaScript, no build step, no frameworks.
- Set an AWS budget alert before anything else.

## What we are building
A clerk photographs a delivery paper (challan). The app extracts the table with a Bedrock vision model, compares it to an expected order using plain Python, highlights mismatches, lets the clerk correct and approve, saves to DynamoDB, and exports CSV.
Design rule: AI reads, code decides, human approves. The model must never judge correctness.

## Repo layout (keep it this small)
- `web/index.html`, `web/app.js`, `web/style.css`
- `lambda/lambda_function.py` (router + extraction + save + history)
- `lambda/checker.py` (pure functions, easy to test)
- `lambda/expected_orders.json` (fake sample orders)
- `samples/` (fake challan images + the answer key for each)
- `README.md`, `HANDOVER.md`, `PROGRESS.md`

## API contract (one Function URL, POST, JSON body)
- `{action:"check", orderId, imageBase64, mediaType}` returns `{extraction, flags, usageLeft}`
- `{action:"save", orderId, rows, flags, approvedBy}` returns `{runId}`
- `{action:"history"}` returns `{runs:[...]}`
Errors always return `{error: "plain English message"}` with a suitable HTTP status.

## Extraction JSON the model must return
```
{"doc_type":"challan|lorry_receipt|unknown","doc_number":null,"date":null,"vendor":null,
 "rows":[{"item":"","qty":null,"unit":null,"batch":null,"confidence":"high|medium|low"}],
 "stated_total_qty":null,"notes":null}
```
Prompt rules: return only JSON; use null when unreadable; never guess or fix typos; set confidence honestly. Validate in code, retry once, then return a friendly error.

## Checker flags
QTY_MISMATCH, MISSING_ITEM, EXTRA_ITEM, DUPLICATE_ROW, TOTAL_MISMATCH, LOW_CONFIDENCE. Match item names with difflib ratio >= 0.8 after lowercase and trim. Pure Python, no AI.

## Safety/cost
Daily cap of 150 checks via an atomic counter item in DynamoDB. Reserved concurrency 2. Image resized in the browser to max 1600 px, JPEG quality 0.8. Lambda timeout 60 s, memory 512 MB. Configure CORS only in the Function URL settings, not in code.

## Milestones (stop at every CHECKPOINT)
- **M0 Setup:** confirm macOS tools (git, python3, a browser). Help create a budget alert. CHECKPOINT: he sees the alert in the console.
- **M1 Repo + website:** create repo, add a "hello" `web/index.html`, push, connect Amplify Hosting to the repo. CHECKPOINT: live Amplify URL opens.
- **M2 Pick the model:** in the Bedrock console, find a vision-capable model that works directly in one region without an inference profile. Test with a fake challan in the playground. Record region and model ID in `README.md`. CHECKPOINT: the playground reads a fake challan. If it cannot, tell him and propose the fallback (printed text only, or switch project).
- **M3 Hello Lambda:** DynamoDB table `challancheck` (partition key `runId`, string). Lambda with role allowing only Bedrock InvokeModel and DynamoDB reads/writes on that table. Function URL with CORS. CHECKPOINT: the browser calls it and shows the reply.
- **M4 Extraction:** `check` action calls Bedrock with the image and returns validated JSON. CHECKPOINT: 3 sample images extract correctly.
- **M5 Checker:** write `checker.py`, run it locally on the answer keys. CHECKPOINT: all seeded errors flagged, nothing else flagged.
- **M6 Save and history:** `save`, `history`, usage cap. CHECKPOINT: a saved run appears in the table in the DynamoDB console.
- **M7 Frontend flow:** upload, preview, order dropdown, results table with highlights, editing, approve, history, CSV. CHECKPOINT: the full flow works on the live Amplify URL.
- **M8 Error states and polish:** friendly messages (too large, cap reached, unreadable), loading spinner, clean mobile layout. CHECKPOINT: tested on his phone.
- **M9 Evidence:** 5 fake challans with answer keys, README with an architecture diagram (Mermaid), run instructions, and a short "what fought back" section. CHECKPOINT: README renders on GitHub.
- **M10 Demo rehearsal:** help him script and rehearse the 2:45 video. Do not add features.

## Definition of done
Live URL works from a clean browser. Five sample papers behave as expected. README complete. No secrets in the repo. Budget alert active.

## When stuck
Read the error, check CloudWatch Logs for the Lambda, explain the cause in plain words, try one fix. After two failed tries, stop and tell him exactly what to paste back to Claude in a separate chat for a second opinion.

## PROGRESS.md
Update after every checkpoint (3 lines: done, next, risks).
