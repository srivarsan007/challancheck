const API_URL = "https://vadp3dvlces4qqb3irv4htctoi0afrbz.lambda-url.ap-southeast-2.on.aws/";
const MAX_IMAGE_DIM = 1600;
const JPEG_QUALITY = 0.8;

const EXPECTED_ORDERS = {
  "ORD-101": {
    vendor: "Sunrise Office Supplies",
    items: [
      { item: "A4 Copier Paper 75GSM", qty: 10, unit: "Reams" },
      { item: "Blue Ballpoint Pens (Pack of 10)", qty: 5, unit: "Boxes" },
      { item: "Whiteboard Marker Black", qty: 12, unit: "Pcs" },
      { item: "Spiral Notebook 200 Pages", qty: 20, unit: "Nos" },
    ],
  },
  "ORD-102": {
    vendor: "Metro Hardware Traders",
    items: [
      { item: "Steel Hex Bolt M8", qty: 100, unit: "Pcs" },
      { item: "PVC Insulation Tape", qty: 20, unit: "Rolls" },
      { item: "LED Tube Light 20W", qty: 15, unit: "Nos" },
    ],
  },
  "ORD-103": {
    vendor: "GreenLeaf Pantry Supply",
    items: [
      { item: "Paper Cups 200ml (Pack of 50)", qty: 10, unit: "Packs" },
      { item: "Filter Coffee Powder 500g", qty: 6, unit: "Bags" },
      { item: "Sugar Sachets (Box of 100)", qty: 4, unit: "Boxes" },
    ],
  },
  "ORD-104": {
    vendor: "Campus Lab Consumables",
    items: [
      { item: "Nitrile Gloves Medium (Box of 100)", qty: 8, unit: "Boxes" },
      { item: "Distilled Water 5L Can", qty: 6, unit: "Cans" },
    ],
  },
  "ORD-105": {
    vendor: "Apex Electricals",
    items: [
      { item: "Ethernet Patch Cable 2m", qty: 25, unit: "Nos" },
      { item: "Surge Protector 4-Socket", qty: 5, unit: "Nos" },
    ],
  },
};

const SAMPLE_TEXTS = {
  "ORD-101": `Vendor: Sunrise Office Supplies
Challan No: CH-2026-0101
Date: 2026-12-17
A4 Copier Paper 75GSM | 10 | Reams | B-204 | high
Blue Ballpoint Pens (Pack of 10) | 5 | Boxes | B-118 | high
Whiteboard Marker Black | 12 | Pcs | B-309 | high
Spiral Notebook 200 Pages | 20 | Nos | B-412 | high
Total Quantity: 47`,
  "ORD-102": `Vendor: Metro Hardware Traders
Challan No: CH-2026-0102
Date: 2026-12-17
Steel Hex Bolt M8 | 80 | Pcs | H-01 | high
PVC Insulation Tape | 20 | Rolls | H-02 | low
LED Tube Light 20W | 15 | Nos | H-03 | high
Total Quantity: 115`,
  "ORD-103": `Vendor: GreenLeaf Pantry Supply
Challan No: CH-2026-0103
Date: 2026-12-17
Paper Cups 200ml (Pack of 50) | 10 | Packs | G-11 | high
Filter Coffee Powder 500g | 6 | Bags | G-12 | high
Green Tea Bags (Box of 25) | 4 | Boxes | G-99 | high
Total Quantity: 20`,
  "ORD-104": `Vendor: Campus Lab Consumables
Challan No: CH-2026-0104
Date: 2026-12-17
Nitrile Gloves Medium (Box of 100) | 8 | Boxes | L-07 | high
Nitrile Gloves Medium (Box of 100) | 8 | Boxes | L-07 | high
Distilled Water 5L Can | 6 | Cans | L-08 | high
Total Quantity: 22`,
  "ORD-105": `Vendor: Apex Electricals
Challan No: CH-2026-0105
Date: 2026-12-17
  ethernet patch cable 2m  | 25 | Nos | E-15 | high
Surge Protector 4 Socket | 5 | Nos | E-16 | medium
Total Quantity: 35`,
};

const state = {
  imageBase64: null,
  mediaType: "image/jpeg",
  extraction: null,
  rows: [],
  flags: [],
  historyRuns: [],
  textFromOcr: false,
};

const els = {
  orderSelect: document.getElementById("orderSelect"),
  expectedPreview: document.getElementById("expectedPreview"),
  imageInput: document.getElementById("imageInput"),
  dropZone: document.getElementById("dropZone"),
  imageMeta: document.getElementById("imageMeta"),
  rawTextInput: document.getElementById("rawTextInput"),
  loadSampleBtn: document.getElementById("loadSampleBtn"),
  previewImg: document.getElementById("previewImg"),
  previewEmpty: document.getElementById("previewEmpty"),
  checkBtn: document.getElementById("checkBtn"),
  addRowBtn: document.getElementById("addRowBtn"),
  approveBtn: document.getElementById("approveBtn"),
  exportCsvBtn: document.getElementById("exportCsvBtn"),
  refreshHistoryBtn: document.getElementById("refreshHistoryBtn"),
  approvedByInput: document.getElementById("approvedByInput"),
  toastStack: document.getElementById("toastStack"),
  usageBadge: document.getElementById("usageBadge"),
  stickyWrap: document.querySelector(".sticky-topbar-wrap"),
  statRows: document.getElementById("statRows"),
  statFlags: document.getElementById("statFlags"),
  statStatus: document.getElementById("statStatus"),
  docSummary: document.getElementById("docSummary"),
  flagsSummary: document.getElementById("flagsSummary"),
  rowsBody: document.getElementById("rowsBody"),
  historyBody: document.getElementById("historyBody"),
};

function showStatus(message, type = "info") {
  const meta = {
    success: { icon: "✓", title: "Success", duration: 5000 },
    error: { icon: "!", title: "Attention Needed", duration: 7500 },
    info: { icon: "i", title: "Update", duration: 4000 },
  }[type] || { icon: "i", title: "Update", duration: 4000 };

  const toast = document.createElement("div");
  toast.className = `toast ${type}`;
  toast.innerHTML = `
    <span class="toast-icon" aria-hidden="true">${meta.icon}</span>
    <div class="toast-body">
      <div class="toast-title">${meta.title}</div>
      <div class="toast-msg">${escapeHtml(message)}</div>
    </div>
    <button class="toast-close" type="button" aria-label="Close notification">&times;</button>
  `;

  const dismiss = () => {
    toast.classList.add("toast-out");
    setTimeout(() => toast.remove(), 220);
  };

  toast.querySelector(".toast-close").addEventListener("click", dismiss);
  while (els.toastStack.children.length >= 3) {
    els.toastStack.firstElementChild.remove();
  }
  els.toastStack.appendChild(toast);
  setTimeout(dismiss, meta.duration);
}

function setButtonBusy(btn, isBusy, busyText, idleText) {
  btn.disabled = isBusy;
  btn.classList.toggle("is-loading", isBusy);
  btn.textContent = isBusy ? busyText : idleText;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

async function callApi(payload) {
  const res = await fetch(API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    throw new Error(`Unexpected response (HTTP ${res.status}).`);
  }
  if (!res.ok) {
    throw new Error(data.error || `Request failed (HTTP ${res.status}).`);
  }
  return data;
}

function renderExpectedOrder() {
  const orderId = els.orderSelect.value;
  const order = EXPECTED_ORDERS[orderId];
  if (!order) return;
  const itemsHtml = order.items
    .map((x) => `<li>${escapeHtml(x.item)} — <strong>${escapeHtml(x.qty)}</strong> ${escapeHtml(x.unit)}</li>`)
    .join("");
  els.expectedPreview.innerHTML = `<strong>Vendor:</strong> ${escapeHtml(order.vendor)}<ul>${itemsHtml}</ul>`;
}

function resizeImageToJpeg(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the selected image file."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("The selected file is not a valid image."));
      img.onload = () => {
        let { width, height } = img;
        const scale = Math.min(1, MAX_IMAGE_DIM / Math.max(width, height));
        width = Math.round(width * scale);
        height = Math.round(height * scale);

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);

        const dataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
        const base64 = dataUrl.split(",")[1];
        resolve({ base64, dataUrl, width, height });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function renderFlagsSummary() {
  if (!state.rows.length && !state.flags.length) {
    els.flagsSummary.innerHTML = "No flags yet. Run a check or add rows to review.";
    return;
  }
  if (!state.flags.length) {
    els.flagsSummary.innerHTML = `<span class="flag-pill flag-ok">ALL CLEAR — No mismatches found</span>`;
    return;
  }
  els.flagsSummary.innerHTML = state.flags
    .map((flag) => {
      const cls = flag.code === "LOW_CONFIDENCE" ? "flag-warn" : "flag-err";
      return `<span class="flag-pill ${cls}" title="${escapeHtml(flag.message)}">${escapeHtml(flag.code)}: ${escapeHtml(flag.message)}</span>`;
    })
    .join("");
}

function renderDocSummary() {
  const ext = state.extraction;
  if (!ext) {
    els.docSummary.classList.add("hidden");
    return;
  }
  els.docSummary.classList.remove("hidden");
  els.docSummary.innerHTML = [
    `<strong>Type:</strong> ${escapeHtml(ext.doc_type || "unknown")}`,
    `<strong>Doc #:</strong> ${escapeHtml(ext.doc_number || "-")}`,
    `<strong>Date:</strong> ${escapeHtml(ext.date || "-")}`,
    `<strong>Vendor:</strong> ${escapeHtml(ext.vendor || "-")}`,
    `<strong>Stated Total Qty:</strong> ${escapeHtml(ext.stated_total_qty ?? "-")}`,
  ].join(" &nbsp;|&nbsp; ");
}

function initStickyObserver() {
  if (!els.stickyWrap || !("IntersectionObserver" in window)) return;
  const sentinel = document.createElement("div");
  sentinel.style.height = "1px";
  sentinel.style.marginBottom = "-1px";
  els.stickyWrap.parentNode.insertBefore(sentinel, els.stickyWrap);
  const observer = new IntersectionObserver(
    ([entry]) => {
      els.stickyWrap.classList.toggle("is-stuck", !entry.isIntersecting);
    },
    { threshold: [1] }
  );
  observer.observe(sentinel);
}

function updateFlowAndStats(saved = false) {
  els.statRows.textContent = String(state.rows.length);
  els.statFlags.textContent = String(state.flags.length);
  if (saved) {
    els.statStatus.textContent = "Saved";
  } else if (!state.rows.length && !state.flags.length) {
    els.statStatus.textContent = "Waiting";
  } else if (state.flags.length) {
    els.statStatus.textContent = `${state.flags.length} Issue(s)`;
  } else {
    els.statStatus.textContent = "All Clear";
  }
}

function renderRowsTable() {
  renderDocSummary();
  renderFlagsSummary();
  updateFlowAndStats(false);

  if (!state.rows.length) {
    els.rowsBody.innerHTML = `<tr><td colspan="8" class="empty-cell">No rows loaded yet.</td></tr>`;
    return;
  }

  els.rowsBody.innerHTML = state.rows
    .map((row, idx) => {
      const rowFlags = state.flags.filter((f) => f.rowIndex === idx);
      const hasHardErr = rowFlags.some((f) => f.code !== "LOW_CONFIDENCE");
      const hasWarn = rowFlags.some((f) => f.code === "LOW_CONFIDENCE");
      const rowClass = hasHardErr ? "row-error" : hasWarn ? "row-warn" : "";
      const flagHtml = rowFlags.length
        ? rowFlags
            .map((f) => `<span class="flag-pill ${f.code === "LOW_CONFIDENCE" ? "flag-warn" : "flag-err"}">${escapeHtml(f.code)}</span>`)
            .join("")
        : `<span class="flag-pill flag-ok">OK</span>`;

      const conf = (row.confidence || "medium").toLowerCase();
      return `
        <tr class="${rowClass}" data-idx="${idx}">
          <td>${idx + 1}</td>
          <td><input class="cell-input" type="text" data-field="item" value="${escapeHtml(row.item)}"></td>
          <td><input class="cell-qty" type="number" step="any" data-field="qty" value="${row.qty ?? ""}"></td>
          <td><input class="cell-qty" type="text" data-field="unit" value="${escapeHtml(row.unit)}"></td>
          <td><input class="cell-qty" type="text" data-field="batch" value="${escapeHtml(row.batch)}"></td>
          <td>
            <select data-field="confidence">
              <option value="high" ${conf === "high" ? "selected" : ""}>high</option>
              <option value="medium" ${conf === "medium" ? "selected" : ""}>medium</option>
              <option value="low" ${conf === "low" ? "selected" : ""}>low</option>
            </select>
          </td>
          <td>${flagHtml}</td>
          <td><button class="btn btn-danger btn-sm" type="button" data-remove="${idx}">Remove</button></td>
        </tr>
      `;
    })
    .join("");
}

function csvCell(val) {
  const s = String(val ?? "");
  return `"${s.replaceAll('"', '""')}"`;
}

function downloadCsv(filename, orderId, approvedBy, rows, flags) {
  const headers = ["orderId", "approvedBy", "row", "item", "qty", "unit", "batch", "confidence", "flags"];
  const allFlagSummary = flags.map((f) => f.code).join(";");
  const lines = [headers.join(",")];

  rows.forEach((row, idx) => {
    const rowFlagCodes = flags.filter((f) => f.rowIndex === idx).map((f) => f.code).join(";") || allFlagSummary;
    lines.push(
      [
        csvCell(orderId),
        csvCell(approvedBy),
        idx + 1,
        csvCell(row.item),
        csvCell(row.qty),
        csvCell(row.unit),
        csvCell(row.batch),
        csvCell(row.confidence),
        csvCell(rowFlagCodes),
      ].join(",")
    );
  });

  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function renderHistory() {
  if (!state.historyRuns.length) {
    els.historyBody.innerHTML = `<tr><td colspan="7" class="empty-cell">No saved runs yet.</td></tr>`;
    return;
  }

  els.historyBody.innerHTML = state.historyRuns
    .map((run, idx) => {
      const flagCodes = (run.flags || []).map((f) => f.code || f).join(", ") || "None";
      const created = run.createdAt ? run.createdAt.replace("T", " ").slice(0, 19) : "-";
      return `
        <tr>
          <td><code>${escapeHtml(run.runId)}</code></td>
          <td>${escapeHtml(run.orderId)}</td>
          <td>${escapeHtml(run.approvedBy)}</td>
          <td>${(run.rows || []).length}</td>
          <td>${escapeHtml(flagCodes)}</td>
          <td>${escapeHtml(created)}</td>
          <td><button class="btn btn-secondary btn-sm" type="button" data-history-csv="${idx}">CSV</button></td>
        </tr>
      `;
    })
    .join("");
}

async function loadHistory() {
  try {
    const data = await callApi({ action: "history" });
    state.historyRuns = data.runs || [];
    if (typeof data.usageLeft === "number") {
      els.usageBadge.textContent = `Daily checks left: ${data.usageLeft} / 150`;
    }
    renderHistory();
  } catch (err) {
    els.historyBody.innerHTML = `<tr><td colspan="7" class="empty-cell">${escapeHtml(err.message)}</td></tr>`;
  }
}

async function handleSelectedImage(file) {
  if (!file) return;
  try {
    const resized = await resizeImageToJpeg(file);
    state.imageBase64 = resized.base64;
    state.mediaType = "image/jpeg";
    els.previewImg.src = resized.dataUrl;
    els.previewImg.classList.remove("hidden");
    els.previewEmpty.classList.add("hidden");
    const approxKb = Math.round((resized.base64.length * 3) / 4 / 1024);
    els.imageMeta.textContent = `Ready: ${resized.width} x ${resized.height} px JPEG (~${approxKb} KB)`;
    updateFlowAndStats(false);
    showStatus("Photo ready. Reading the text on it...", "info");
    runPhotoReader(file);
  } catch (err) {
    showStatus(err.message, "error");
  }
}

// Reads the photo in the browser (Tesseract.js). The clerk can edit the text; Lambda + checker.py still decide.
async function runPhotoReader(file) {
  if (!window.ChallanOCR) return;
  state.textFromOcr = false;
  els.checkBtn.disabled = true;
  try {
    const result = await window.ChallanOCR.readChallan(file, (p) => {
      els.imageMeta.textContent = `Reading photo... ${Math.round(p * 100)}%`;
    });
    if (!result.text.trim()) throw new Error("No text found on this photo. Try a clearer, straighter photo.");
    els.rawTextInput.value = result.text;
    state.textFromOcr = true;
    els.imageMeta.textContent = `Photo read (${Math.round(result.avgConfidence)}% confidence). Fix any wrong text, then click Check Challan.`;
    showStatus("Photo read. Review the text, then click Check Challan.", "success");
  } catch (err) {
    els.imageMeta.textContent = "Could not read this photo.";
    showStatus(`${err.message} You can paste the text instead.`, "error");
  } finally {
    els.checkBtn.disabled = false;
  }
}

els.orderSelect.addEventListener("change", renderExpectedOrder);

els.imageInput.addEventListener("change", (e) => {
  handleSelectedImage(e.target.files?.[0]);
});

els.dropZone.addEventListener("dragover", (e) => {
  e.preventDefault();
  els.dropZone.classList.add("is-dragover");
});

els.dropZone.addEventListener("dragleave", () => {
  els.dropZone.classList.remove("is-dragover");
});

els.dropZone.addEventListener("drop", (e) => {
  e.preventDefault();
  els.dropZone.classList.remove("is-dragover");
  const file = e.dataTransfer?.files?.[0];
  handleSelectedImage(file);
});

els.loadSampleBtn.addEventListener("click", () => {
  const orderId = els.orderSelect.value;
  els.rawTextInput.value = SAMPLE_TEXTS[orderId] || "";
  state.textFromOcr = false;
  showStatus(`Loaded sample challan text for ${orderId}. Click Check Challan to verify.`, "info");
});

els.checkBtn.addEventListener("click", async () => {
  const rawText = els.rawTextInput.value.trim();
  if (!state.imageBase64 && !rawText) {
    showStatus("Please upload a challan photo or paste/load printed challan text first.", "error");
    return;
  }
  setButtonBusy(els.checkBtn, true, "Checking...", "Check Challan");
  showStatus("Sending challan to AWS Lambda for extraction and verification...", "info");

  try {
    const data = await callApi({
      action: "check",
      orderId: els.orderSelect.value,
      imageBase64: state.imageBase64,
      mediaType: state.mediaType,
      rawText,
      source: state.textFromOcr ? "ocr" : "text",
    });
    state.extraction = data.extraction || null;
    state.rows = (data.extraction && data.extraction.rows) ? data.extraction.rows.map((r) => ({ ...r })) : [];
    state.flags = data.flags || [];
    if (typeof data.usageLeft === "number") {
      els.usageBadge.textContent = `Daily checks left: ${data.usageLeft} / 150`;
    }
    renderRowsTable();
    showStatus(`Check complete: ${state.rows.length} row(s) extracted, ${state.flags.length} flag(s).`, "success");
  } catch (err) {
    showStatus(err.message, "error");
  } finally {
    setButtonBusy(els.checkBtn, false, "Checking...", "Check Challan");
  }
});

els.addRowBtn.addEventListener("click", () => {
  state.rows.push({ item: "", qty: 1, unit: "Nos", batch: "", confidence: "high" });
  renderRowsTable();
});

els.rowsBody.addEventListener("input", (e) => {
  const tr = e.target.closest("tr[data-idx]");
  if (!tr) return;
  const idx = Number(tr.dataset.idx);
  const field = e.target.dataset.field;
  if (!field || !state.rows[idx]) return;
  if (field === "qty") {
    const val = e.target.value.trim();
    state.rows[idx].qty = val === "" ? null : Number(val);
  } else {
    state.rows[idx][field] = e.target.value;
  }
});

els.rowsBody.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-remove]");
  if (!btn) return;
  const idx = Number(btn.dataset.remove);
  state.rows.splice(idx, 1);
  state.flags = state.flags
    .filter((f) => f.rowIndex !== idx)
    .map((f) => (f.rowIndex != null && f.rowIndex > idx ? { ...f, rowIndex: f.rowIndex - 1 } : f));
  renderRowsTable();
});

els.approveBtn.addEventListener("click", async () => {
  const approvedBy = els.approvedByInput.value.trim();
  if (!state.rows.length) {
    showStatus("Add or extract at least one row before approving.", "error");
    return;
  }
  if (!approvedBy) {
    showStatus("Please enter the clerk/approver name before saving.", "error");
    els.approvedByInput.focus();
    return;
  }

  setButtonBusy(els.approveBtn, true, "Saving...", "Approve & Save");
  try {
    const data = await callApi({
      action: "save",
      orderId: els.orderSelect.value,
      rows: state.rows,
      flags: state.flags,
      approvedBy,
    });
    showStatus(`Approved & saved to DynamoDB! Run ID: ${data.runId}`, "success");
    updateFlowAndStats(true);
    await loadHistory();
  } catch (err) {
    showStatus(err.message, "error");
  } finally {
    setButtonBusy(els.approveBtn, false, "Saving...", "Approve & Save");
  }
});

els.exportCsvBtn.addEventListener("click", () => {
  if (!state.rows.length) {
    showStatus("No rows to export yet.", "error");
    return;
  }
  const orderId = els.orderSelect.value;
  const approvedBy = els.approvedByInput.value.trim() || "Unapproved";
  downloadCsv(`challancheck-${orderId}.csv`, orderId, approvedBy, state.rows, state.flags);
});

els.historyBody.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-history-csv]");
  if (!btn) return;
  const run = state.historyRuns[Number(btn.dataset.historyCsv)];
  if (!run) return;
  downloadCsv(`${run.runId}.csv`, run.orderId, run.approvedBy, run.rows || [], run.flags || []);
});

els.refreshHistoryBtn.addEventListener("click", loadHistory);

initStickyObserver();
renderExpectedOrder();
loadHistory();
