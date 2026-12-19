/* ChallanCheck in-browser OCR (reads the photo; Python on Lambda still decides).
 * Pipeline: grayscale -> adaptive threshold -> erase table grid lines -> Tesseract.js -> text lines.
 * The pure function `preprocessRgba` has no browser dependency so it can be tested in Node.
 */
(function (root) {
  "use strict";

  var TESS_SRC = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
  var LANG_PATH = "https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int";
  var TARGET_WIDTH = 2000;

  /** rgba: Uint8ClampedArray, returns new RGBA array with black ink on white. */
  function preprocessRgba(rgba, w, h) {
    var n = w * h;
    var gray = new Uint8Array(n);
    for (var i = 0, p = 0; i < n; i++, p += 4) {
      gray[i] = (rgba[p] * 299 + rgba[p + 1] * 587 + rgba[p + 2] * 114) / 1000;
    }
    // integral image for fast local mean
    var integral = new Float64Array((w + 1) * (h + 1));
    for (var y = 1; y <= h; y++) {
      var rowSum = 0;
      for (var x = 1; x <= w; x++) {
        rowSum += gray[(y - 1) * w + (x - 1)];
        integral[y * (w + 1) + x] = integral[(y - 1) * (w + 1) + x] + rowSum;
      }
    }
    var half = Math.max(8, Math.round(w / 50));
    var ink = new Uint8Array(n);
    for (var yy = 0; yy < h; yy++) {
      var y0 = Math.max(0, yy - half), y1 = Math.min(h, yy + half + 1);
      for (var xx = 0; xx < w; xx++) {
        var x0 = Math.max(0, xx - half), x1 = Math.min(w, xx + half + 1);
        var sum = integral[y1 * (w + 1) + x1] - integral[y0 * (w + 1) + x1] -
                  integral[y1 * (w + 1) + x0] + integral[y0 * (w + 1) + x0];
        var mean = sum / ((x1 - x0) * (y1 - y0));
        var g = gray[yy * w + xx];
        ink[yy * w + xx] = (g < mean - 14 && g < 170) ? 1 : 0;
      }
    }
    // erase long ruled lines (table borders)
    var rowCount = new Int32Array(h), colCount = new Int32Array(w);
    for (var r = 0; r < h; r++) for (var c = 0; c < w; c++) {
      if (ink[r * w + c]) { rowCount[r]++; colCount[c]++; }
    }
    var pad = 2;
    for (var r2 = 0; r2 < h; r2++) {
      if (rowCount[r2] > 0.45 * w) {
        for (var rr = Math.max(0, r2 - pad); rr <= Math.min(h - 1, r2 + pad); rr++) {
          for (var cc = 0; cc < w; cc++) ink[rr * w + cc] = 0;
        }
      }
    }
    for (var c2 = 0; c2 < w; c2++) {
      if (colCount[c2] > 0.30 * h) {
        for (var cx = Math.max(0, c2 - pad); cx <= Math.min(w - 1, c2 + pad); cx++) {
          for (var ry = 0; ry < h; ry++) ink[ry * w + cx] = 0;
        }
      }
    }
    var out = new Uint8ClampedArray(n * 4);
    for (var k = 0, q = 0; k < n; k++, q += 4) {
      var v = ink[k] ? 0 : 255;
      out[q] = v; out[q + 1] = v; out[q + 2] = v; out[q + 3] = 255;
    }
    return out;
  }

  /** Turn Tesseract lines into parser-friendly text. Low-confidence table rows get a "| low" tag. */
  function linesToText(lines) {
    var out = [];
    (lines || []).forEach(function (ln) {
      var t = String(ln.text || "").replace(/\s+/g, " ").trim();
      t = t.replace(/^\|+\s*/, "").replace(/\s*\|+$/, "").trim();
      if (!t) return;
      var cells = t.split("|").length;
      if (cells === 4 && typeof ln.confidence === "number" && ln.confidence < 80) t += " | low";
      out.push(t);
    });
    return out.join("\n");
  }

  var scriptPromise = null;
  function loadTesseract() {
    if (root.Tesseract) return Promise.resolve(root.Tesseract);
    if (scriptPromise) return scriptPromise;
    scriptPromise = new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = TESS_SRC;
      s.onload = function () { resolve(root.Tesseract); };
      s.onerror = function () { scriptPromise = null; reject(new Error("Could not load the photo reader. Check your internet and try again.")); };
      document.head.appendChild(s);
    });
    return scriptPromise;
  }

  async function fileToCanvas(file) {
    var bmp = await createImageBitmap(file);
    var scale = TARGET_WIDTH / bmp.width;
    scale = Math.max(0.5, Math.min(scale, 2.5));
    var w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
    var canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    var ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    var img = ctx.getImageData(0, 0, w, h);
    var cleaned = preprocessRgba(img.data, w, h);
    ctx.putImageData(new ImageData(cleaned, w, h), 0, 0);
    return canvas;
  }

  /** file: a File from <input>. onProgress(0..1, label). Returns {text, avgConfidence}. */
  async function readChallan(file, onProgress) {
    if (onProgress) onProgress(0.02, "Preparing photo");
    var T = await loadTesseract();
    var canvas = await fileToCanvas(file);
    var worker = await T.createWorker("eng", 1, {
      langPath: LANG_PATH,
      logger: function (m) {
        if (onProgress && m && typeof m.progress === "number") {
          var base = m.status === "recognizing text" ? 0.3 : 0.05;
          var span = m.status === "recognizing text" ? 0.7 : 0.25;
          onProgress(base + span * m.progress, m.status);
        }
      }
    });
    try {
      await worker.setParameters({ tessedit_pageseg_mode: "6", preserve_interword_spaces: "1" });
      var res = await worker.recognize(canvas);
      return { text: linesToText(res.data.lines), avgConfidence: res.data.confidence };
    } finally {
      await worker.terminate();
    }
  }

  var api = { preprocessRgba: preprocessRgba, linesToText: linesToText, readChallan: readChallan };
  root.ChallanOCR = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
