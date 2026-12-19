import * as pdfjsLib from "./vendor/pdfjs/build/pdf.mjs";

const asset = (p) => (globalThis.chrome?.runtime?.getURL ? chrome.runtime.getURL(p) : new URL(p, location.href).href);
pdfjsLib.GlobalWorkerOptions.workerSrc = asset("vendor/pdfjs/build/pdf.worker.mjs");

const $ = (s) => document.querySelector(s);
const el = {
  dropzone: $("#dropzone"), viewer: $("#viewer"), fileInput: $("#fileInput"),
  openFileBtn: $("#openFileBtn"), pickBtn: $("#pickBtn"), openUrlBtn: $("#openUrlBtn"),
  pdfUrl: $("#pdfUrl"), settingsBtn: $("#settingsBtn"),
  canvas: $("#pdfCanvas"), canvasStack: $("#canvasStack"), textLayer: $("#textLayer"),
  canvasPane: $("#canvasPane"), pageLoading: $("#pageLoading"),
  selPop: $("#selPop"), selTranslate: $("#selTranslate"), selCard: $("#selCard"),
  selBody: $("#selBody"), selFoot: $("#selFoot"), selClose: $("#selClose"),
  prevBtn: $("#prevBtn"), nextBtn: $("#nextBtn"), pageNum: $("#pageNum"), pageCount: $("#pageCount"),
  zoomIn: $("#zoomIn"), zoomOut: $("#zoomOut"), fitBtn: $("#fitBtn"), zoomLabel: $("#zoomLabel"),
  translateBtn: $("#translateBtn"), ocrBtn: $("#ocrBtn"), autoTranslate: $("#autoTranslate"),
  blocks: $("#blocks"), sideEmpty: $("#sideEmpty"), pageMeta: $("#pageMeta"), toast: $("#toast"),
};

const state = {
  pdf: null, page: 1, pages: 0, scale: 1, fit: true,
  blocks: [], translations: new Map(), stats: new Map(),
  port: null, translating: false, renderTask: null, loadSeq: 0,
  settings: null, auto: true, name: "", viewport: null,
  selText: "", selRect: null, selPort: null, selStartBlock: null,
  dragging: false, lastPoint: null,
  ocrWorker: null, ocrPages: new Map(), ocrRunning: false,
};

const CMAP = asset("vendor/pdfjs/cmaps/");
const FONTS = asset("vendor/pdfjs/standard_fonts/");

function toast(text, ms = 2600) {
  el.toast.textContent = text;
  el.toast.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.toast.classList.remove("show"), ms);
}

function fmtCost(n) { return "¥" + Number(n || 0).toFixed(4); }

function isCjk(ch) { return /[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/.test(ch || ""); }

function joinText(a, b) {
  if (!a) return b;
  if (!b) return a;
  const left = a.slice(-1), right = b.slice(0, 1);
  if (/\s/.test(left) || /\s/.test(right)) return a + b;
  if (isCjk(left) || isCjk(right)) return a + b;
  if (/[A-Za-z0-9]$/.test(left) && /^[A-Za-z0-9]/.test(right)) return a + " " + b;
  return a + " " + b;
}

function normalizeLine(s) {
  return s.replace(/[ \t]+/g, " ").replace(/\s+([,.;:!?，。；：！？])/g, "$1").trim();
}

function joinLine(items) {
  let text = "";
  let prev = null;
  for (const it of items) {
    const raw = it.str;
    const str = raw.trim();
    if (!str) continue;
    if (!text) { text = str; prev = it; continue; }
    const gap = it.x - ((prev.x || 0) + (prev.w || 0));
    const left = text.slice(-1), right = str.slice(0, 1);
    let space;
    if (/^\s/.test(raw) || /\s$/.test(text)) space = true;
    else if (isCjk(left) || isCjk(right)) space = false;
    else space = gap > Math.max(0.7, it.size * 0.14);
    text += (space ? " " : "") + str;
    prev = it;
  }
  return text;
}

function collectLines(items) {
  items.sort((a, b) => (b.y - a.y) || (a.x - b.x));
  const lines = [];
  for (const it of items) {
    const tol = Math.max(2, it.size * 0.35);
    let line = lines.find((l) => Math.abs(l.y - it.y) <= tol && Math.abs(l.size - it.size) < Math.max(2, it.size * 0.45));
    if (!line) {
      line = { y: it.y, size: it.size, items: [] };
      lines.push(line);
    }
    line.items.push(it);
  }
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    line.text = normalizeLine(joinLine(line.items));
    line.size = line.items.reduce((m, it) => Math.max(m, it.size), line.size || 0);
    line.minX = line.items.reduce((m, it) => Math.min(m, it.x), Infinity);
    line.maxX = line.items.reduce((m, it) => Math.max(m, it.x + (it.w || 0)), 0);
  }
  lines.sort((a, b) => (b.y - a.y) || (a.x - b.x));
  return lines.filter((l) => l.text.length > 0);
}

function splitColumns(lines, pageWidth) {
  if (!pageWidth || pageWidth < 460 || lines.length < 18) return null;
  const mid = pageWidth / 2;
  const left = lines.filter((l) => l.maxX <= mid + 2);
  const right = lines.filter((l) => l.minX >= mid - 2);
  const cross = lines.filter((l) => l.minX < mid - 2 && l.maxX > mid + 2);
  const cols = (left.length + right.length) / lines.length;
  if (left.length < lines.length * 0.18 || right.length < lines.length * 0.18) return null;
  if (cols < 0.72 || cross.length > lines.length * 0.18) return null;
  return { left, right, cross };
}

function buildLines(content, pageWidth) {
  const items = (content.items || [])
    .filter((it) => it && typeof it.str === "string" && it.str.trim())
    .map((it) => {
      const tr = it.transform || [1, 0, 0, 1, 0, 0];
      const size = Math.hypot(tr[2], tr[3]) || Math.abs(tr[3]) || it.height || 10;
      return { str: it.str, x: tr[4] || 0, y: tr[5] || 0, size, w: it.width || 0 };
    });
  const all = collectLines(items);
  const cols = splitColumns(all, pageWidth);
  if (!cols) return all;
  const left = cols.left.map((l) => ({ ...l, newColumn: false }));
  const right = cols.right.map((l, i) => ({ ...l, newColumn: i === 0 }));
  return cols.cross.concat(left, right);
}

function buildParagraphs(lines, pageWidth = 0) {
  if (!lines.length) return [];
  const sizes = lines.map((l) => l.size).sort((a, b) => a - b);
  const median = sizes[Math.floor(sizes.length / 2)] || 10;
  const baseX = Math.min(...lines.map((l) => l.minX || 0));
  const tocLines = lines.filter((l) => /\d+\s*$/.test(l.text) && (/\.{2,}/.test(l.text) || l.text.length < 160));

  if (tocLines.length >= 4 && tocLines.length >= lines.length * 0.45) {
    return lines.map((l) => ({
      text: l.text,
      y: l.y,
      size: l.size,
      toc: true,
      heading: /^\d+\.\s/.test(l.text) || l.size > median * 1.12,
      indent: Math.max(0, Math.min(6, Math.round(((l.minX || 0) - baseX) / Math.max(8, l.size)))),
      top: l.y + l.size,
      bottom: l.y - l.size * 0.35,
    }));
  }

  const out = [];
  let cur = null;
  let prev = null;

  const flush = () => {
    if (cur && cur.text.trim()) out.push(cur);
    cur = null;
  };

  for (const line of lines) {
    const gap = prev ? prev.y - line.y : 0;
    const sizeJump = prev ? (line.size > prev.size * 1.28 || line.size < prev.size * 0.72) : false;
    const bullet = /^([•·▪◦‣\-–—*]|\(?\d+[.)、]|[A-Za-z][.)])\s+/.test(line.text);
    const newPara = !cur || line.newColumn || gap > Math.max(prev.size, line.size) * 1.75 || sizeJump || (bullet && cur.text.length > 50);
    if (newPara) {
      flush();
      cur = {
        text: line.text, y: line.y, size: line.size,
        heading: line.size > median * 1.14,
        indent: Math.max(0, Math.min(3, Math.round(((line.minX || 0) - baseX) / Math.max(10, line.size * 1.4)))),
        top: line.y + line.size,
        bottom: line.y - line.size * 0.35,
      };
    } else {
      const splitWord = /^[a-z]\s/.test(line.text) && prev && prev.maxX > (pageWidth || 0) * 0.72;
      const hyphen = /[A-Za-z]-$/.test(cur.text) && /^[a-z]/.test(line.text);
      if (hyphen) cur.text = cur.text.slice(0, -1) + line.text;
      else if (splitWord) cur.text = cur.text + line.text;
      else cur.text = joinText(cur.text, line.text);
      cur.top = Math.max(cur.top || 0, line.y + line.size);
      cur.bottom = Math.min(cur.bottom ?? Infinity, line.y - line.size * 0.35);
    }
    prev = line;
    if (cur && cur.text.length > 1600) {
      const cut = cur.text.lastIndexOf(" ", 1500);
      if (cut > 600) {
        const rest = cur.text.slice(cut + 1).trim();
        cur.text = cur.text.slice(0, cut).trim();
        flush();
        cur = { text: rest, y: line.y, size: line.size };
      }
    }
  }
  flush();
  return out.filter((b) => b.text.replace(/\s/g, "").length > 1);
}

async function extract(page) {
  const content = await page.getTextContent({ normalizeWhitespace: true, disableCombineTextItems: false });
  const width = page.getViewport({ scale: 1 }).width;
  return buildParagraphs(buildLines(content, width), width);
}

function settingsTarget(s) {
  return (s && s.targetLang) || tlDefaultTarget();
}

const hasBuiltin = () => typeof Translator !== "undefined";
function usableProf(p) {
  if (!p) return false;
  if (p.provider === "chrome-builtin") return hasBuiltin();
  if (p.provider !== "deepl" && !p.baseUrl) return false;
  return !!p.model && (!!p.apiKey || tlKeyless(p.provider));
}
function hasCredentials(s) {
  if (!s) return false;
  if (usableProf({ provider: s.provider, apiKey: s.apiKey, model: s.model, baseUrl: s.baseUrl })) return true;
  if (!s.fallbackEnabled) return false;
  const fp = s.fallbackProvider || "qwen-mt-cn";
  const qwen = fp.startsWith("qwen-mt");
  return usableProf({
    provider: fp,
    apiKey: s.fallbackApiKey || "",
    model: s.fallbackModel || (qwen ? "qwen-mt-flash" : ""),
    baseUrl: s.fallbackBaseUrl || (qwen ? "https://maas.qianwenaiapi.com/compatible-mode/v1" : ""),
  });
}

async function getSettings() {
  try {
    const d = await chrome.storage.local.get("butea_settings");
    return d.butea_settings || {};
  } catch (_) { return {}; }
}

function setStatus(text) { el.pageMeta.textContent = text || ""; }

function renderBlocks() {
  clearHits();
  el.blocks.innerHTML = "";
  el.sideEmpty.hidden = state.blocks.length > 0;
  if (!state.blocks.length) {
    el.sideEmpty.textContent = tl("本页没有可提取的文字。可能是扫描件，点「OCR 本页」识别后再翻译。");
    return;
  }
  const cache = state.translations.get(state.page);
  state.blocks.forEach((b, i) => {
    const div = document.createElement("div");
    div.className = "block" + (b.heading ? " heading" : "") + (b.toc ? " toc" : "");
    if (b.indent) div.style.paddingLeft = (15 + b.indent * 12) + "px";
    const orig = document.createElement("div");
    orig.className = "orig";
    orig.textContent = b.text;
    const trans = document.createElement("div");
    trans.className = "trans";
    trans.dataset.i = String(i);
    if (cache && cache[i]) trans.textContent = cache[i];
    else if (state.translating) { trans.classList.add("pending"); trans.textContent = ""; }
    else { trans.textContent = "—"; trans.style.color = "var(--dim)"; }
    div.appendChild(orig);
    div.appendChild(trans);
    el.blocks.appendChild(div);
  });
}

function updateStats() {
  const st = state.stats.get(state.page);
  if (!st) { setStatus(state.blocks.length ? tl("{0} 段", state.blocks.length) : ""); return; }
  setStatus(`${tl("{0} 段", state.blocks.length)}${st.cost ? " · " + fmtCost(st.cost) : ""}${st.cached ? tl(" · 缓存") : ""}`);
}

function setTrans(index, text, final) {
  const node = el.blocks.querySelector(`.trans[data-i="${index}"]`);
  if (!node) return;
  node.classList.remove("pending");
  node.classList.remove("error");
  node.style.color = "";
  node.textContent = text;
  if (final) {
    let cache = state.translations.get(state.page);
    if (!cache) { cache = []; state.translations.set(state.page, cache); }
    cache[index] = text;
  }
}

function showError(msg) {
  const node = el.blocks.querySelector(".trans.pending");
  if (node) {
    node.classList.remove("pending");
    node.classList.add("error");
    node.textContent = msg;
  }
  toast(msg, 4200);
}

async function ensurePdfPack(s, sampleText, targetLang, allowDownload, onProgress) {
  if (!s || s.provider !== "chrome-builtin" || !hasBuiltin() || !sampleText) return true;
  let src = "";
  try {
    if (typeof LanguageDetector !== "undefined" && (await LanguageDetector.availability()) === "available") {
      const top = (await (await LanguageDetector.create()).detect(sampleText.slice(0, 2000)))[0];
      if (top && top.detectedLanguage !== "und" && top.confidence >= 0.5) src = top.detectedLanguage;
    }
  } catch (_) {}
  if (!src) src = tlGuessLang(sampleText);
  if (/^zh/i.test(src)) src = tlGuessLang(sampleText) === "zh-Hant" ? "zh-Hant" : "zh";
  const tgt = tlLangBcp(targetLang);
  if (!src || !tgt || src === tgt) return true;
  let st = "";
  try { st = await Translator.availability({ sourceLanguage: src, targetLanguage: tgt }); } catch (_) {}
  if (st !== "downloadable" && st !== "downloading") return true;
  if (!allowDownload) {
    toast(tl("首次翻译这种语言需要先下载语言包，请点上方「翻译本页」开始下载。"), 4500);
    return false;
  }
  if (onProgress) onProgress(0);
  try {
    await Translator.create({
      sourceLanguage: src,
      targetLanguage: tgt,
      monitor(m) {
        m.addEventListener("downloadprogress", (e) => {
          if (onProgress) onProgress(Math.round((e.loaded || 0) * 100));
        });
      },
    });
    return true;
  } catch (e) {
    toast(tl("语言包下载失败：{0}", (e && e.message) || ""), 4500);
    return false;
  }
}

async function translatePage(force = false, fromClick = false) {
  if (!state.pdf || state.translating) return;
  if (!state.blocks.length) { toast(tl("本页没有可翻译的文字")); return; }
  if (state.translations.has(state.page) && !force) { renderBlocks(); updateStats(); return; }
  if (force) state.translations.delete(state.page);
  const s = await getSettings();
  state.settings = s;
  if (!hasCredentials(s)) {
    toast(tl("请先在设置里连接翻译服务"));
    return;
  }
  const target = settingsTarget(s);
  const sampleText = state.blocks.map((b) => b.text).join("\n").slice(0, 2000);
  let notified = false;
  const packOk = await ensurePdfPack(s, sampleText, target, fromClick, (pct) => {
    if (!notified) {
      notified = true;
      el.translateBtn.disabled = true;
      toast(tl("第一次翻译这种语言，需要下载语言包（约 80 MB）"), 3500);
    }
    el.translateBtn.textContent = tl("正在下载语言包 {0}%", pct);
  });
  if (!packOk) {
    el.translateBtn.disabled = false;
    el.translateBtn.textContent = tl("翻译本页");
    return;
  }
  state.translating = true;
  el.translateBtn.disabled = true;
  el.translateBtn.textContent = tl("翻译中…");
  renderBlocks();

  const pageAtStart = state.page;
  let acc = [];
  let finished = false;
  let port;
  try {
    port = chrome.runtime.connect({ name: "butea-translate" });
  } catch (_) {
    state.translating = false; el.translateBtn.disabled = false; el.translateBtn.textContent = tl("翻译本页");
    showError(tl("扩展刚更新，请刷新此页后再试"));
    return;
  }
  state.port = port;

  port.onMessage.addListener((msg) => {
    if (state.port !== port || pageAtStart !== state.page) return;
    if (msg.type === "seg") {
      acc[msg.index] = msg.text;
      setTrans(msg.index, msg.text, false);
    } else if (msg.type === "skip") {
      acc[msg.index] = "";
      setTrans(msg.index, "", false);
    } else if (msg.type === "done") {
      finished = true;
      state.translations.set(pageAtStart, acc);
      state.stats.set(pageAtStart, { cost: msg.stats?.cost || 0, cached: (msg.stats?.cached || 0) > 0 });
      state.translating = false;
      state.port = null;
      el.translateBtn.disabled = false;
      el.translateBtn.textContent = tl("重新翻译");
      renderBlocks();
      updateStats();
      try { port.disconnect(); } catch (_) {}
    } else if (msg.type === "error") {
      finished = true;
      state.translating = false;
      state.port = null;
      el.translateBtn.disabled = false;
      el.translateBtn.textContent = tl("翻译本页");
      showError(msg.message || tl("翻译失败"));
      try { port.disconnect(); } catch (_) {}
    }
  });
  port.onDisconnect.addListener(() => {
    if (state.port === port) state.port = null;
    if (!finished && pageAtStart === state.page) {
      state.translating = false;
      el.translateBtn.disabled = false;
      el.translateBtn.textContent = tl("翻译本页");
      showError(tl("翻译连接中断，请重试"));
    }
  });

  port.postMessage({ type: "start", texts: state.blocks.map((b) => b.text), targetLang: target });
}

function syncOcrButton() {
  if (!el.ocrBtn) return;
  if (state.ocrRunning) {
    el.ocrBtn.disabled = true;
    return;
  }
  const hasText = !!(state.blocks && state.blocks.length);
  el.ocrBtn.disabled = !state.pdf || hasText;
  el.ocrBtn.textContent = tl("OCR 本页");
}

async function getOcrWorker() {
  if (state.ocrWorker) return state.ocrWorker;
  if (!globalThis.Tesseract) throw new Error(tl("OCR 组件未加载"));
  toast(tl("首次 OCR 需要加载识别引擎，请稍候…"), 3500);
  const worker = await Tesseract.createWorker("eng+chi_sim", 1, {
    workerPath: asset("vendor/tesseract/worker.min.js"),
    corePath: asset("vendor/tesseract/tesseract-core-simd.wasm.js"),
    langPath: asset("vendor/tesseract/lang"),
    workerBlobURL: false,
    gzip: true,
    logger: (m) => {
      if (!state.ocrRunning || !el.ocrBtn) return;
      if (m.status === "recognizing text") {
        el.ocrBtn.textContent = "OCR " + Math.round((m.progress || 0) * 100) + "%";
      }
    },
  });
  await worker.setParameters({
    tessedit_pageseg_mode: "3",
    preserve_interword_spaces: "1",
  });
  state.ocrWorker = worker;
  return worker;
}

async function ocrCurrentPage() {
  if (!state.pdf || state.ocrRunning) return;
  const pageNo = state.page;
  state.ocrRunning = true;
  syncOcrButton();
  try {
    const page = await state.pdf.getPage(pageNo);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(2, 3000 / Math.max(1, base.width));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const ctx = canvas.getContext("2d", { alpha: false });
    await page.render({ canvasContext: ctx, viewport, canvas }).promise;

    const worker = await getOcrWorker();
    const result = await worker.recognize(canvas);
    const data = result.data || {};
    let texts = [];
    if (Array.isArray(data.paragraphs) && data.paragraphs.length) {
      texts = data.paragraphs.map((p) => p.text);
    } else if (Array.isArray(data.lines) && data.lines.length) {
      texts = data.lines.map((l) => l.text);
    } else {
      texts = String(data.text || "").split(/\n{2,}/);
    }
    texts = texts.map((t) => String(t || "").replace(/[ \t]+\n/g, "\n").trim()).filter((t) => t.replace(/\s/g, "").length > 1);
    if (!texts.length) throw new Error(tl("OCR 没有识别到文字"));
    const blocks = texts.map((text) => ({ text, y: 0, top: 0, bottom: 0, ocr: true }));
    state.ocrPages.set(pageNo, blocks);
    if (state.page === pageNo) {
      state.blocks = blocks;
      state.ocrRunning = false;
      syncOcrButton();
      renderBlocks();
      updateStats();
      if (state.auto) translatePage();
      toast(tl("OCR 完成，共 {0} 段", blocks.length), 2200);
    }
  } catch (e) {
    console.error(e);
    state.ocrRunning = false;
    syncOcrButton();
    if (state.ocrWorker) {
      try { await state.ocrWorker.terminate(); } catch (_) {}
      state.ocrWorker = null;
    }
    toast(tl("OCR 失败：") + (e?.message || e), 5000);
  } finally {
    if (state.ocrRunning) {
      state.ocrRunning = false;
      syncOcrButton();
    }
  }
}

function cancelTranslation() {
  if (state.port) {
    try { state.port.postMessage({ type: "cancel" }); state.port.disconnect(); } catch (_) {}
    state.port = null;
  }
  state.translating = false;
  el.translateBtn.disabled = false;
  el.translateBtn.textContent = tl("翻译本页");
}

async function renderPage(num, opts = {}) {
  if (!state.pdf) return;
  const seq = ++state.loadSeq;
  if (state.translating && num !== state.page) cancelTranslation();
  const page = await state.pdf.getPage(num);
  if (seq !== state.loadSeq) return;
  hideSelPop();
  el.textLayer.innerHTML = "";
  const base = page.getViewport({ scale: 1 });
  let scale = state.scale;
  if (state.fit) {
    const avail = Math.max(320, (el.canvasPane.clientWidth || 900) - 36);
    scale = Math.max(0.45, Math.min(2.8, avail / base.width));
    state.scale = scale;
  }
  const viewport = page.getViewport({ scale });
  state.viewport = viewport;
  const ratio = window.devicePixelRatio || 1;
  const canvas = el.canvas;
  canvas.width = Math.floor(viewport.width * ratio);
  canvas.height = Math.floor(viewport.height * ratio);
  canvas.style.width = Math.floor(viewport.width) + "px";
  canvas.style.height = Math.floor(viewport.height) + "px";
  const ctx = canvas.getContext("2d", { alpha: false });
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  if (state.renderTask) { try { state.renderTask.cancel(); } catch (_) {} }
  el.pageLoading.hidden = false;
  state.renderTask = page.render({ canvasContext: ctx, viewport, canvas });
  try { await state.renderTask.promise; } catch (e) {
    if (e?.name !== "RenderingCancelledException") console.warn(e);
  }
  if (seq !== state.loadSeq) return;
  // 透明文本层：既用于精确选词，也不遮挡 PDF 画面
  try {
    const layer = el.textLayer;
    layer.innerHTML = "";
    layer.style.setProperty("--scale-factor", String(viewport.scale));
    const textLayer = new pdfjsLib.TextLayer({
      textContentSource: page.streamTextContent(),
      container: layer,
      viewport,
    });
    await textLayer.render();
  } catch (e) {
    console.warn("text layer", e);
  }
  if (seq !== state.loadSeq) return;
  el.pageLoading.hidden = true;
  el.zoomLabel.textContent = Math.round(scale * 100) + "%";

  state.page = num;
  el.pageNum.value = String(num);
  el.prevBtn.disabled = num <= 1;
  el.nextBtn.disabled = num >= state.pages;
  el.blocks.innerHTML = "";
  el.sideEmpty.hidden = false;
  el.sideEmpty.textContent = tl("正在提取本页文字…");
  const extracted = await extract(page);
  if (seq !== state.loadSeq) return;
  state.blocks = (extracted && extracted.length) ? extracted : (state.ocrPages.get(num) || []);
  renderBlocks();
  syncOcrButton();
  updateStats();
  if (state.auto && !state.translations.has(num)) {
    setTimeout(() => { if (state.page === num) translatePage(); }, 80);
  }
}

async function openPdf(data, name) {
  try {
    if (state.pdf) { try { state.pdf.destroy(); } catch (_) {} }
    if (state.port) { try { state.port.disconnect(); } catch (_) {} state.port = null; }
    state.pdf = null; state.page = 1; state.blocks = []; state.translations.clear(); state.stats.clear(); state.ocrPages.clear(); hideSelPop(); closeSelCard();
    state.translating = false; state.name = name || "PDF";
    el.translateBtn.disabled = false; el.translateBtn.textContent = tl("翻译本页");
    el.dropzone.hidden = true; el.viewer.hidden = false;
    el.blocks.innerHTML = "";
    el.sideEmpty.hidden = false;
    el.sideEmpty.textContent = tl("正在打开 PDF…");
    const task = pdfjsLib.getDocument({
      data: data instanceof Uint8Array ? data : new Uint8Array(data),
      cMapUrl: CMAP, cMapPacked: true, standardFontDataUrl: FONTS,
      isEvalSupported: false,
    });
    state.pdf = await task.promise;
    state.pages = state.pdf.numPages;
    el.pageCount.textContent = String(state.pages);
    el.pageNum.max = String(state.pages);
    el.pageNum.value = "1";
    document.title = name ? `${name} · Transleaf PDF` : "Transleaf PDF";
    el.toast.classList.remove("show");
    await renderPage(1);
  } catch (e) {
    console.error(e);
    el.viewer.hidden = true; el.dropzone.hidden = false;
    toast(tl("打开 PDF 失败：") + (e?.message || e), 5000);
  }
}

async function loadFile(file) {
  if (!file) return;
  if (file.type && file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
    toast(tl("请选择 PDF 文件")); return;
  }
  const buf = await file.arrayBuffer();
  await openPdf(new Uint8Array(buf), file.name.replace(/\.pdf$/i, ""));
}

async function loadUrl(url) {
  if (!url) return;
  try {
    toast(tl("正在下载 PDF…"), 1800);
    let res;
    try {
      res = await fetch(url, { credentials: "include" });
    } catch (_) {
      res = await fetch(url);
    }
    if (!res.ok) throw new Error("HTTP " + res.status);
    const buf = await res.arrayBuffer();
    let name = "PDF";
    try { name = decodeURIComponent(new URL(url).pathname.split("/").pop() || "PDF").replace(/\.pdf$/i, ""); } catch (_) {}
    await openPdf(new Uint8Array(buf), name);
  } catch (e) {
    console.error(e);
    toast(tl("无法打开链接：") + (e?.message || e), 4500);
  }
}

function normSel(s) {
  return String(s || "").replace(/\s+/g, " ").trim();
}

function clearHits() {
  el.blocks.querySelectorAll(".block.hit").forEach((n) => n.classList.remove("hit"));
}

function blockAtClient(x, y) {
  if (!state.viewport || !state.blocks.length) return null;
  const cr = el.canvas.getBoundingClientRect();
  if (x < cr.left || x > cr.right || y < cr.top || y > cr.bottom) return null;
  const p = state.viewport.convertToPdfPoint(x - cr.left, y - cr.top);
  let nearest = -1;
  let best = Infinity;
  state.blocks.forEach((b, i) => {
    const top = Number.isFinite(b.top) ? b.top : b.y;
    const bottom = Number.isFinite(b.bottom) ? b.bottom : b.y;
    if (p[1] <= top + 4 && p[1] >= bottom - 4) { nearest = i; best = 0; return; }
    const d = Math.abs(p[1] - (top + bottom) / 2);
    if (d < best) { best = d; nearest = i; }
  });
  return nearest >= 0 ? nearest : null;
}

function spansInBlock(index) {
  const b = state.blocks[index];
  if (!b || !state.viewport) return [];
  const cr = el.canvas.getBoundingClientRect();
  const top = Number.isFinite(b.top) ? b.top : b.y;
  const bottom = Number.isFinite(b.bottom) ? b.bottom : b.y;
  return [...el.textLayer.querySelectorAll("span")].filter((span) => {
    const r = span.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const p = state.viewport.convertToPdfPoint((r.left + r.right) / 2 - cr.left, (r.top + r.bottom) / 2 - cr.top);
    return p[1] >= bottom - 2 && p[1] <= top + 2;
  });
}

function clampSelectionToPoint(x, y) {
  const end = blockAtClient(x, y);
  if (end == null) return false;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return false;
  const range = sel.getRangeAt(0);
  const spans = spansInBlock(end);
  const last = spans[spans.length - 1];
  if (!last || !last.firstChild) return false;
  const endNode = range.endContainer;
  if (last === endNode || last.contains(endNode)) return false;
  const endIsOutside =
    endNode === el.textLayer ||
    (endNode.nodeType === 1 && endNode.contains(last)) ||
    (last !== endNode && !last.contains(endNode) && (last.compareDocumentPosition(endNode) & Node.DOCUMENT_POSITION_FOLLOWING));
  if (!endIsOutside) return false;
  range.setEnd(last.firstChild, last.firstChild.textContent.length);
  sel.removeAllRanges();
  sel.addRange(range);
  return true;
}

function geometryHits(rects, q = "") {
  if (!state.viewport || !el.canvas || !rects || !rects.length) return [];
  const first = rects[0];
  const last = rects[rects.length - 1];
  const y1 = first.top + Math.min(8, Math.max(1, first.height / 2));
  const y2 = last.top + Math.min(8, Math.max(1, last.height / 2));
  const startBlock = blockAtClient(first.left + 1, y1);
  const endBlock = blockAtClient(last.right - 1, y2);
  if (startBlock != null && endBlock != null) {
    const a = Math.min(startBlock, endBlock);
    const b = Math.max(startBlock, endBlock);
    const out = [];
    for (let i = a; i <= b; i++) out.push(i);
    return out;
  }

  const cr = el.canvas.getBoundingClientRect();
  if (!cr.width || !cr.height) return [];
  let top = -Infinity;
  let bottom = Infinity;
  for (const r of rects) {
    if (r.bottom < cr.top || r.top > cr.bottom) continue;
    const x = Math.max(0, Math.min(cr.width, (r.left + r.right) / 2 - cr.left));
    const yA = Math.max(0, Math.min(cr.height, r.top - cr.top));
    const yB = Math.max(0, Math.min(cr.height, r.bottom - cr.top));
    const p1 = state.viewport.convertToPdfPoint(x, yA);
    const p2 = state.viewport.convertToPdfPoint(x, yB);
    top = Math.max(top, p1[1], p2[1]);
    bottom = Math.min(bottom, p1[1], p2[1]);
  }
  if (!Number.isFinite(top) || !Number.isFinite(bottom) || top < bottom) return [];
  const hits = [];
  state.blocks.forEach((b, i) => {
    const bt = Number.isFinite(b.top) ? b.top : b.y;
    const bb = Number.isFinite(b.bottom) ? b.bottom : b.y;
    const overlap = Math.min(top, bt) - Math.max(bottom, bb);
    if (overlap > 0) hits.push(i);
  });
  return hits;
}

function textHits(q) {
  const norms = state.blocks.map((b) => normSel(b.text));
  const full = norms.join(" ");
  const pos = full.indexOf(q);
  if (pos < 0) return [];
  let start = 0;
  let end = 0;
  const hits = [];
  for (let i = 0; i < norms.length; i++) {
    const s = start;
    const e = start + norms[i].length;
    if (pos < e && pos + q.length > s) hits.push(i);
    start = e + 1;
  }
  return hits;
}

function highlightSelection(text, rects) {
  clearHits();
  const q = normSel(text);
  if (!q || !/[\p{L}\p{N}]/u.test(q)) return;

  // 按选区起点/终点落在哪个段落来映射，避免相邻段落坐标重叠导致多选。
  let hits = geometryHits(rects, q);
  if (!hits.length) hits = textHits(q);
  hits.forEach((i) => el.blocks.children[i]?.classList.add("hit"));
}

function placeSelPop(rect) {
  const w = 64, h = 32;
  let left = rect.left + rect.width / 2 - w / 2;
  left = Math.max(8, Math.min(window.innerWidth - w - 8, left));
  let top = rect.top - h - 8;
  if (top < 8) top = rect.bottom + 8;
  el.selPop.style.left = left + "px";
  el.selPop.style.top = top + "px";
}

function placeSelCard(rect) {
  const w = Math.min(380, window.innerWidth - 24);
  let left = rect.left;
  left = Math.max(10, Math.min(window.innerWidth - w - 10, left));
  let top = rect.bottom + 10;
  if (top + 220 > window.innerHeight - 10) top = Math.max(10, rect.top - 240);
  el.selCard.style.left = left + "px";
  el.selCard.style.top = top + "px";
}

function hideSelPop() {
  el.selPop.hidden = true;
}

function closeSelCard() {
  el.selCard.hidden = true;
  if (state.selPort) {
    try { state.selPort.postMessage({ type: "cancel" }); state.selPort.disconnect(); } catch (_) {}
    state.selPort = null;
  }
}

function onSelectionChange() {
  if (state.dragging && state.lastPoint) {
    clampSelectionToPoint(state.lastPoint.x, state.lastPoint.y);
  }
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.anchorNode || !el.textLayer.contains(sel.anchorNode)) {
    hideSelPop();
    clearHits();
    return;
  }
  const text = sel.toString().trim();
  if (!text || !/[\p{L}\p{N}]/u.test(text)) { hideSelPop(); clearHits(); return; }
  let rect = null;
  try { rect = sel.getRangeAt(0).getBoundingClientRect(); } catch (_) {}
  if (!rect || (!rect.width && !rect.height)) { hideSelPop(); return; }
  state.selText = text;
  state.selRect = rect;
  placeSelPop(rect);
  el.selPop.hidden = false;
  let rects = null;
  try { rects = sel.getRangeAt(0).getClientRects(); } catch (_) {}
  highlightSelection(text, rects);
}

async function translateSelection() {
  const text = state.selText;
  if (!text) return;
  const s = await getSettings();
  if (!hasCredentials(s)) { toast(tl("请先在设置里连接翻译服务")); return; }
  hideSelPop();
  if (state.selPort) { try { state.selPort.disconnect(); } catch (_) {} state.selPort = null; }
  el.selCard.hidden = false;
  el.selBody.textContent = tl("翻译中…");
  el.selBody.classList.remove("error");
  el.selFoot.textContent = "";
  placeSelCard(state.selRect || { left: 20, top: 20, bottom: 60 });

  const target = s.targetLang || tlDefaultTarget();
  const packOk = await ensurePdfPack(s, text, target, true, (pct) => {
    el.selBody.textContent = tl("正在下载语言包 {0}%", pct);
  });
  if (!packOk) {
    el.selCard.hidden = true;
    return;
  }

  let port;
  try {
    port = chrome.runtime.connect({ name: "butea-selection" });
  } catch (_) {
    el.selBody.textContent = tl("扩展刚更新，请刷新此页后再试");
    return;
  }
  state.selPort = port;
  let acc = "";
  port.onMessage.addListener((msg) => {
    if (state.selPort !== port) return;
    if (msg.type === "delta") {
      acc += msg.text || "";
      el.selBody.textContent = acc;
    } else if (msg.type === "reset") {
      acc = "";
      el.selBody.textContent = tl("翻译中…");
      el.selBody.classList.remove("error");
    } else if (msg.type === "done") {
      el.selBody.textContent = acc || "—";
      const cost = Number(msg.cost || 0);
      el.selFoot.textContent = msg.cached
        ? tl("缓存命中 · 0 token")
        : cost ? fmtCost(cost) + tl(" · 仅本次") : (msg.label || "");
      try { port.disconnect(); } catch (_) {}
      state.selPort = null;
    } else if (msg.type === "error") {
      el.selBody.classList.add("error");
      el.selBody.textContent = msg.message || tl("翻译失败");
      el.selFoot.textContent = tl("失败");
      try { port.disconnect(); } catch (_) {}
      state.selPort = null;
    }
  });
  port.onDisconnect.addListener(() => {
    if (state.selPort === port) state.selPort = null;
  });
  port.postMessage({ type: "start", text, targetLang: target });
}

function bind() {
  el.openFileBtn.addEventListener("click", () => el.fileInput.click());
  el.pickBtn.addEventListener("click", () => el.fileInput.click());
  el.fileInput.addEventListener("change", () => { if (el.fileInput.files[0]) loadFile(el.fileInput.files[0]); el.fileInput.value = ""; });
  el.openUrlBtn.addEventListener("click", () => loadUrl(el.pdfUrl.value.trim()));
  el.pdfUrl.addEventListener("keydown", (e) => { if (e.key === "Enter") loadUrl(el.pdfUrl.value.trim()); });
  el.settingsBtn.addEventListener("click", () => chrome.runtime.openOptionsPage());

  el.dropzone.addEventListener("dragover", (e) => { e.preventDefault(); el.dropzone.classList.add("drag"); });
  el.dropzone.addEventListener("dragleave", () => el.dropzone.classList.remove("drag"));
  el.dropzone.addEventListener("drop", (e) => {
    e.preventDefault(); el.dropzone.classList.remove("drag");
    const f = e.dataTransfer?.files?.[0]; if (f) loadFile(f);
  });
  document.addEventListener("dragover", (e) => e.preventDefault());
  document.addEventListener("drop", (e) => {
    e.preventDefault();
    if (e.target && e.target.closest && e.target.closest("#dropzone")) return;
    const f = e.dataTransfer?.files?.[0]; if (f) loadFile(f);
  });

  el.prevBtn.addEventListener("click", () => { if (state.pdf && state.page > 1) renderPage(state.page - 1); });
  el.nextBtn.addEventListener("click", () => { if (state.pdf && state.page < state.pages) renderPage(state.page + 1); });
  el.pageNum.addEventListener("change", () => {
    const n = Math.max(1, Math.min(state.pages || 1, parseInt(el.pageNum.value, 10) || 1));
    if (n !== state.page) renderPage(n);
  });
  el.zoomIn.addEventListener("click", () => { state.fit = false; state.scale = Math.min(3.5, state.scale + 0.15); renderPage(state.page); });
  el.zoomOut.addEventListener("click", () => { state.fit = false; state.scale = Math.max(0.4, state.scale - 0.15); renderPage(state.page); });
  el.fitBtn.addEventListener("click", () => { state.fit = true; renderPage(state.page); });
  el.translateBtn.addEventListener("click", () => translatePage(true, true));
  el.ocrBtn.addEventListener("click", ocrCurrentPage);
  el.selTranslate.addEventListener("click", translateSelection);
  el.selClose.addEventListener("click", closeSelCard);
  let selTimer = 0;
  document.addEventListener("selectionchange", () => {
    clearTimeout(selTimer);
    selTimer = setTimeout(onSelectionChange, 60);
  });
  document.addEventListener("mousedown", (e) => {
    const inText = el.textLayer.contains(e.target);
    state.selStartBlock = inText ? blockAtClient(e.clientX, e.clientY) : null;
    state.dragging = inText;
    state.lastPoint = inText ? { x: e.clientX, y: e.clientY } : null;
    if (!el.selPop.contains(e.target)) hideSelPop();
    if (!el.selCard.contains(e.target) && !el.selPop.contains(e.target)) closeSelCard();
    if (!inText) clearHits();
  });
  document.addEventListener("mousemove", (e) => {
    if (state.dragging) state.lastPoint = { x: e.clientX, y: e.clientY };
  });
  document.addEventListener("mouseup", (e) => {
    if (state.selStartBlock != null) {
      clampSelectionToPoint(e.clientX, e.clientY);
      state.selStartBlock = null;
    }
    state.dragging = false;
    state.lastPoint = null;
    onSelectionChange();
  });
  el.canvasPane.addEventListener("scroll", hideSelPop, { passive: true });
  el.autoTranslate.addEventListener("change", () => {
    state.auto = el.autoTranslate.checked;
    try { chrome.storage.local.set({ butea_pdf_auto: state.auto }); } catch (_) {}
  });

  window.addEventListener("resize", () => {
    if (state.pdf && state.fit) {
      clearTimeout(bind.resizeT);
      bind.resizeT = setTimeout(() => renderPage(state.page), 180);
    }
  });
}

async function init() {
  bind();
  state.settings = await getSettings();
  try {
    const d = await chrome.storage.local.get("butea_pdf_auto");
    if (typeof d.butea_pdf_auto === "boolean") state.auto = d.butea_pdf_auto;
  } catch (_) {}
  el.autoTranslate.checked = state.auto;

  const q = new URLSearchParams(location.search);
  const url = q.get("url");
  if (url) {
    el.pdfUrl.value = url;
    loadUrl(url);
  }
}

init();
