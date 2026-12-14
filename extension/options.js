const $ = (s) => document.querySelector(s);

const DEFAULTS = {
  provider: "qwen-mt-cn",
  apiKey: "",
  model: "qwen-mt-flash",
  baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  targetLang: tlDefaultTarget(),
  mode: "bilingual",
  autoTranslate: false,
  selectionEnabled: true,
  siteAuto: {},
};

let currentSiteAuto = {};

const PRESETS = {
  "qwen-mt": { model: "qwen-mt-flash", url: "https://dashscope.aliyuncs.com/compatible-mode/v1" },
  "qwen-mt-cn": { model: "qwen-mt-flash", url: "https://maas.qianwenaiapi.com/compatible-mode/v1" },
  "qwen-mt-intl": { model: "qwen-mt-flash", url: "https://ap-southeast-1.maas.qwencloudapi.com/compatible-mode/v1" },
  "deepseek": { model: "deepseek-chat", url: "https://api.deepseek.com/v1" },
  "openai": { model: "gpt-5-mini", url: "https://api.openai.com/v1" },
  "gemini": { model: "gemini-3-flash", url: "https://generativelanguage.googleapis.com/v1beta/openai" },
  "anthropic": { model: "claude-haiku-4-5", url: "https://api.anthropic.com" },
  "ollama": { model: "qwen3:8b", url: "http://localhost:11434/v1" },
  "local-hy": { model: "", url: "http://localhost:11434/v1" },
};

const QWEN_NAMES = { "qwen-mt-cn": "千问AI平台", "qwen-mt": "阿里云百炼", "qwen-mt-intl": "QwenCloud 国际" };
const isLocal = (p) => p === "local-hy" || p === "ollama";
const pathOf = (p) => (p || "").startsWith("qwen-mt") ? "mt" : (isLocal(p) ? "local" : "llm");

function normalizeChatUrl(base) {
  let b = (base || "").trim().replace(/\/+$/, "");
  if (/\/chat\/completions$/.test(b)) return b;
  if (/\/v1$/.test(b) || /\/openai$/.test(b)) return b + "/chat/completions";
  return b + "/v1/chat/completions";
}
function normalizeMessagesUrl(base) {
  let b = (base || "").trim().replace(/\/+$/, "");
  if (/\/messages$/.test(b)) return b;
  if (/\/v1$/.test(b)) return b + "/messages";
  return b + "/v1/messages";
}

function isQwen(s) {
  return (s.provider || "").indexOf("qwen-mt") === 0 || /^qwen-mt/i.test(s.model || "");
}

function explain(status, body) {
  if (status === 401) return tl("Key 无效，或者和所选服务商不匹配（401）");
  if (status === 403) return tl("这个 Key 没有权限（403）");
  if (status === 404) return tl("接口地址或模型名称不对（404）");
  if (status === 429) return tl("请求太频繁，或余额不足（429）");
  if (status >= 500) return tl("服务商暂时出错（{0}）", status);
  return status + "：" + (body || "").slice(0, 160);
}

// 用任意一份 provider 配置发一次最小请求；返回 { ok, text }
async function probe(s) {
  const qwen = isQwen(s);
  const isA = s.provider === "anthropic";
  const url = isA ? normalizeMessagesUrl(s.baseUrl) : normalizeChatUrl(s.baseUrl);
  const headers = { "Content-Type": "application/json" };
  let body;

  if (isA) {
    headers["x-api-key"] = s.apiKey;
    headers["anthropic-version"] = "2023-06-01";
    headers["anthropic-dangerous-direct-browser-access"] = "true";
    body = { model: s.model, max_tokens: 4, messages: [{ role: "user", content: "ping" }] };
  } else {
    headers["Authorization"] = "Bearer " + s.apiKey;
    body = qwen
      ? {
          model: s.model,
          messages: [{ role: "user", content: "Hello" }],
          translation_options: { source_lang: "English", target_lang: "Chinese" },
          max_tokens: 16,
          stream: false,
        }
      : { model: s.model, max_tokens: 4, messages: [{ role: "user", content: "ping" }] };
  }

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: ctl.signal });
    if (!res.ok) return { ok: false, status: res.status, text: explain(res.status, await res.text().catch(() => "")) };
    return { ok: true, text: tl("✓ 连接成功") };
  } catch (e) {
    return { ok: false, text: e.name === "AbortError" ? tl("超过 15 秒没有响应") : tl("连不上：请检查网络、代理或接口地址") };
  } finally {
    clearTimeout(timer);
  }
}

// 通义千问的 Key 分三个平台，用户通常分不清自己的是哪个：
// 从当前平台开始依次试，第一个通了就用它（多数人只发一次请求）
async function probeQwen(s) {
  const order = [s.provider].concat(Object.keys(QWEN_NAMES).filter((p) => p !== s.provider));
  let first = null;
  for (const p of order) {
    const r = await probe(Object.assign({}, s, { provider: p, baseUrl: PRESETS[p].url }));
    if (r.ok) return { ok: true, provider: p, text: tl("✓ 连接成功 · {0}", tl(QWEN_NAMES[p])) };
    if (!first) first = r;
    if (r.status && r.status !== 401 && r.status !== 403) break;
  }
  return first;
}

async function testConnection() {
  const s = readForm();
  const el = $("#testStatus");
  el.className = "status";
  const fail = (msg) => { el.textContent = msg; connState = "idle"; renderPill(); };
  if (!s.apiKey && !isLocal(s.provider)) return fail(tl("请先填入 Key"));
  if (isLocal(s.provider) && !s.model) return fail(tl("请先点「检测模型」并选一个模型"));
  el.textContent = tl("测试中…");
  connState = "testing";
  renderPill();

  const autoQwen = Object.keys(QWEN_NAMES).includes(s.provider) && s.baseUrl === PRESETS[s.provider].url;
  const r = autoQwen ? await probeQwen(s) : await probe(s);
  if (r.ok && r.provider && r.provider !== s.provider) {
    $("#provider").value = r.provider;
    $("#baseUrl").value = PRESETS[r.provider].url;
    await persist(false);
  }
  el.textContent = r.text;
  el.classList.add(r.ok ? "ok" : "err");
  connState = r.ok ? "ok" : "err";
  renderUI();
}

async function testFallback() {
  const s = readFallbackForm();
  const el = $("#fallbackStatus");
  el.className = "status";
  if (!s.apiKey && !isLocal(s.provider)) {
    el.textContent = tl("请先填入备用服务的 Key");
    return;
  }
  if (!s.model) { el.textContent = tl("请先填入模型名称"); return; }
  el.textContent = tl("测试中…");
  const r = await probe(s);
  el.textContent = r.text;
  el.classList.add(r.ok ? "ok" : "err");
}

function fixBaseUrl(url) {
  return String(url || "").trim().replace(/\/\/maas\.qianwenai\.com(?=\/|$)/i, "//maas.qianwenaiapi.com");
}

function readForm() {
  return {
    provider: $("#provider").value,
    apiKey: $("#apiKey").value.trim(),
    model: $("#model").value.trim(),
    baseUrl: fixBaseUrl($("#baseUrl").value),
    targetLang: $("#targetLang").value,
    uiLang: $("#uiLang").value,
    mode: $("#mode").value,
    autoTranslate: $("#autoTranslate").value === "true",
    selectionEnabled: $("#selectionEnabled").value === "true",
    siteAuto: currentSiteAuto,
    fallbackEnabled: $("#fallbackEnabled") ? $("#fallbackEnabled").value === "true" : false,
    fallbackProvider: $("#fallbackProvider") ? $("#fallbackProvider").value : "qwen-mt-cn",
    fallbackModel: $("#fallbackModel") ? $("#fallbackModel").value.trim() : "",
    fallbackBaseUrl: $("#fallbackBaseUrl") ? fixBaseUrl($("#fallbackBaseUrl").value) : "",
    fallbackApiKey: $("#fallbackApiKey") ? $("#fallbackApiKey").value.trim() : "",
  };
}

function readFallbackForm() {
  return {
    provider: $("#fallbackProvider") ? $("#fallbackProvider").value : "qwen-mt-cn",
    apiKey: $("#fallbackApiKey") ? $("#fallbackApiKey").value.trim() : "",
    model: $("#fallbackModel") ? $("#fallbackModel").value.trim() : "",
    baseUrl: $("#fallbackBaseUrl") ? fixBaseUrl($("#fallbackBaseUrl").value) : "",
  };
}

async function load() {
  const data = await chrome.storage.local.get(["butea_settings", "butea_usage", "butea_last_error", "butea_last_used"]);
  const s = Object.assign({}, DEFAULTS, data.butea_settings || {});
  applyForm(s);
  renderUsage(data.butea_usage || {});
  renderLastError(data.butea_last_error || null);
  renderLastUsed(data.butea_last_used || null);
  probeLocal();
}

// 向本地服务要模型列表（Ollama / llama.cpp / LM Studio 都支持 /v1/models）
let localModels = [];
async function probeLocal(showHelp) {
  const el = $("#localStatus");
  if (!isLocal($("#provider").value)) { el.textContent = ""; return; }
  const base = $("#baseUrl").value.trim().replace(/\/+$/, "");
  if (!base) { el.textContent = ""; return; }
  el.className = "status";
  el.textContent = tl("检测中…");
  localModels = [];
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 4000);
  let problem = "";
  try {
    const r = await fetch((/\/v1$/.test(base) ? base : base + "/v1") + "/models", { signal: ctl.signal, cache: "no-store" });
    if (r.ok) {
      const j = await r.json().catch(() => null);
      localModels = ((j && j.data) || []).map((m) => m.id).filter(Boolean);
      if (localModels.length && !localModels.includes($("#model").value)) {
        $("#model").value = localModels.find((m) => /hy-mt|translategemma/i.test(m)) || localModels[0];
        scheduleSave(0);
      }
      el.textContent = localModels.length ? tl("在线 · 找到 {0} 个模型", localModels.length) : tl("在线，但还没有下载任何模型");
      el.classList.add(localModels.length ? "ok" : "err");
    } else {
      problem = r.status === 403 ? tl("本地服务拒绝了扩展的请求（403）") : tl("本地服务有响应但出错（{0}）", r.status);
    }
  } catch (e) {
    problem = e.name === "AbortError" ? tl("超过 4 秒没有响应") : tl("连不上本地服务");
  } finally {
    clearTimeout(timer);
  }
  if (problem) { el.textContent = problem; el.classList.add("err"); }
  if (showHelp) $("#localHelp").hidden = !problem;
  renderUI();
}

function renderLastUsed(rec) {
  const el = $("#lastUsed");
  if (!el) return;
  if (!rec) { el.textContent = ""; return; }
  const when = rec.at ? new Date(rec.at).toLocaleString() : "";
  const via = rec.used === "fallback" ? tl("（备选接管）") : tl("（主服务）");
  el.textContent = tl("上次翻译：{0}", (rec.label || rec.model || "?") + via + (when ? " · " + when : ""));
}

function renderLastError(err) {
  const el = $("#lastError");
  if (!el) return;
  if (!err) { el.textContent = ""; return; }
  let host = "";
  try { host = new URL(err.baseUrl).host; } catch (_) {}
  const time = err.at ? new Date(err.at).toLocaleTimeString() : "";
  el.textContent = tl("最近错误：") + (err.message || tl("未知")) +
    (host ? " @ " + host : "") + (time ? " · " + time : "");
}

function applyForm(s) {
  $("#provider").value = s.provider || "qwen-mt";
  $("#apiKey").value = s.apiKey || "";
  $("#model").value = s.model || "";
  $("#baseUrl").value = s.baseUrl || "";
  $("#targetLang").value = s.targetLang || tlDefaultTarget();
  $("#uiLang").value = s.uiLang || "";
  $("#mode").value = s.mode === "hover" || s.mode === "translation" ? s.mode : "bilingual";
  $("#autoTranslate").value = String(!!s.autoTranslate);
  $("#selectionEnabled").value = String(s.selectionEnabled !== false);
  if ($("#fallbackProvider") && $("#provider")) {
    $("#fallbackProvider").innerHTML = $("#provider").innerHTML;   // 复用服务商列表
  }
  if ($("#fallbackEnabled")) $("#fallbackEnabled").value = String(!!s.fallbackEnabled);
  if ($("#fallbackProvider")) $("#fallbackProvider").value = s.fallbackProvider || "qwen-mt-cn";
  if ($("#fallbackModel")) $("#fallbackModel").value = s.fallbackModel || "";
  if ($("#fallbackBaseUrl")) $("#fallbackBaseUrl").value = s.fallbackBaseUrl || "";
  if ($("#fallbackApiKey")) $("#fallbackApiKey").value = s.fallbackApiKey || "";
  currentSiteAuto = s.siteAuto && typeof s.siteAuto === "object" ? s.siteAuto : {};
  connState = "idle";
  renderUI();
}

let connState = "idle";

function setConn(text, cls) {
  const pill = $("#connPill");
  if (!pill) return;
  pill.textContent = text;
  pill.className = "status-pill" + (cls ? " " + cls : "");
}

function renderPill() {
  const keyless = isLocal($("#provider").value);
  if (keyless && connState === "idle") return setConn(tl("本地模型"), "");
  const hasKey = !!$("#apiKey").value.trim();
  if (!hasKey && !keyless) return setConn(tl("未连接"), "");
  if (connState === "ok") return setConn(tl("已连接"), "ok");
  if (connState === "err") return setConn(tl("连接失败"), "err");
  if (connState === "testing") return setConn(tl("测试中…"), "");
  return setConn(tl("尚未测试"), "");
}

function renderUI() {
  const provider = $("#provider").value;
  const path = pathOf(provider);
  document.querySelectorAll("#pathCards [data-path]").forEach((c) => {
    c.classList.toggle("on", c.dataset.path === path);
  });
  document.querySelectorAll("#providerCards [data-provider]").forEach((c) => {
    c.classList.toggle("on", c.dataset.provider === provider);
  });
  $("#pathMt").hidden = path !== "mt";
  $("#pathLlm").hidden = path !== "llm";
  $("#pathLocal").hidden = path !== "local";
  $("#keyBlock").hidden = path === "local";

  if (path === "local") {
    const model = $("#model").value.trim();
    if (document.activeElement !== $("#localUrl")) $("#localUrl").value = $("#baseUrl").value;
    const list = localModels.includes(model) || !model ? localModels : [model].concat(localModels);
    const sel = $("#localModel");
    sel.textContent = "";
    if (!list.length) sel.add(new Option(tl("先点「检测模型」"), ""));
    list.forEach((m) => sel.add(new Option(m, m)));
    sel.value = model;
  }

  document.querySelectorAll("#modeSeg button").forEach((b) => {
    b.classList.toggle("on", b.dataset.mode === $("#mode").value);
  });
  $("#modeDesc").textContent = {
    bilingual: tl("译文显示在每段原文下方"),
    translation: tl("用译文替换原文"),
    hover: tl("鼠标停在段落上时显示译文"),
  }[$("#mode").value] || "";
  const autoOn = $("#autoTranslate").value === "true";
  const selOn = $("#selectionEnabled").value === "true";
  $("#autoToggle").setAttribute("aria-pressed", String(autoOn));
  $("#selectionToggle").setAttribute("aria-pressed", String(selOn));

  $("#apiKey").placeholder = $("#apiKey").value.trim() ? tl("已保存，粘贴新的 Key 可以替换") : tl("粘贴 Key，例如 sk-...");
  $("#keyLink").href = {
    "qwen-mt": "https://bailian.console.aliyun.com/",
    "qwen-mt-intl": "https://www.qwencloud.com/",
    "openai": "https://platform.openai.com/api-keys",
    "deepseek": "https://platform.deepseek.com/api_keys",
    "anthropic": "https://console.anthropic.com/settings/keys",
    "gemini": "https://aistudio.google.com/app/apikey",
  }[provider] || "https://platform.qianwenai.com/";
  renderPill();
  renderEffective();
}

function renderEffective() {
  const model = $("#model").value.trim() || tl("未填写");
  let host = "";
  try { host = new URL($("#baseUrl").value).host; } catch (_) {}
  $("#effectiveInfo").textContent = tl("正在使用：") + model + (host ? " · " + host : "");
}

function renderUsage(usage) {
  const day = new Date().toISOString().slice(0, 10);
  const u = usage[day] || { cost: 0, calls: 0, inTok: 0, outTok: 0 };
  $("#todayCost").textContent = "¥" + (u.cost || 0).toFixed(4);
  $("#todayCalls").textContent = String(u.calls || 0);
}

let saveTimer = null;

async function persist(showHint) {
  const s = readForm();
  await chrome.storage.local.set({ butea_settings: s });
  if (showHint) {
    const el = $("#saveHint");
    if (el) el.textContent = tl("已自动保存 ") + new Date().toLocaleTimeString();
  }
  return s;
}

function scheduleSave(delay = 450) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { persist(true).catch(() => {}); }, delay);
}

async function save() {
  clearTimeout(saveTimer);
  const s = await persist(false);
  const el = $("#saveHint");
  if (el) el.textContent = tl("已保存 ") + new Date().toLocaleTimeString();
  toast(s.apiKey ? tl("已保存") : tl("已保存，但还没有填 Key"));
}

let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
}

function setProvider(provider) {
  const preset = PRESETS[provider];
  $("#provider").value = provider;
  if (preset) {
    $("#model").value = preset.model;
    $("#baseUrl").value = preset.url;
  }
  $("#testStatus").textContent = "";
  $("#testStatus").className = "status";
  $("#localStatus").textContent = "";
  $("#localHelp").hidden = true;
  localModels = [];
  connState = "idle";
  renderUI();
}

function setFallbackProvider(provider) {
  const preset = PRESETS[provider];
  if ($("#fallbackProvider")) $("#fallbackProvider").value = provider;
  if (preset) {
    if ($("#fallbackModel")) $("#fallbackModel").value = preset.model;
    if ($("#fallbackBaseUrl")) $("#fallbackBaseUrl").value = preset.url;
  }
  const el = $("#fallbackStatus");
  if (el) { el.textContent = ""; el.className = "status"; }
}

async function saveAndTest() {
  clearTimeout(saveTimer);
  await persist(false);
  await testConnection();
}

let lastLlm = "openai";
document.querySelectorAll("#pathCards [data-path]").forEach((card) => {
  card.addEventListener("click", async () => {
    const path = card.dataset.path;
    const cur = $("#provider").value;
    if (pathOf(cur) === path) return;
    if (pathOf(cur) === "llm") lastLlm = cur;
    setProvider(path === "mt" ? "qwen-mt-cn" : (path === "local" ? "local-hy" : lastLlm));
    try { await persist(true); } catch (_) {}
    if (path === "local") probeLocal(false);
  });
});

document.querySelectorAll("#providerCards [data-provider]").forEach((card) => {
  card.addEventListener("click", async () => {
    setProvider(card.dataset.provider);
    try { await persist(true); } catch (_) {}
  });
});

$("#localUrl").addEventListener("input", () => {
  $("#baseUrl").value = $("#localUrl").value.trim();
  renderEffective();
  scheduleSave();
});
$("#localModel").addEventListener("change", () => {
  $("#model").value = $("#localModel").value;
  renderEffective();
  scheduleSave(0);
});
$("#detectBtn").addEventListener("click", () => probeLocal(true));

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-copy]");
  if (!b) return;
  navigator.clipboard.writeText(b.parentElement.querySelector("code").textContent).then(() => toast(tl("已复制")));
});

$("#exportBtn").addEventListener("click", async () => {
  const s = await persist(false);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(s, null, 2)], { type: "application/json" }));
  a.download = "transleaf-settings.json";
  a.click();
  URL.revokeObjectURL(a.href);
});
$("#importBtn").addEventListener("click", () => $("#importFile").click());
$("#importFile").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  let s = null;
  try { s = JSON.parse(await file.text()); } catch (_) {}
  if (!s || typeof s !== "object" || !s.provider) return toast(tl("这不是 Transleaf 的设置文件"));
  s = Object.assign({}, DEFAULTS, s);
  await chrome.storage.local.set({ butea_settings: s });
  applyForm(s);
  probeLocal(false);
  toast(tl("设置已导入"));
});

$("#modeSeg").addEventListener("click", async (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  $("#mode").value = b.dataset.mode;
  renderUI();
  try { await persist(true); } catch (_) {}
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.id) chrome.tabs.sendMessage(tab.id, { type: "setMode", mode: b.dataset.mode }).catch(() => {});
  } catch (_) {}
});

function bindToggle(btnId, selectId) {
  const btn = $(btnId);
  const sel = $(selectId);
  if (!btn || !sel) return;
  btn.addEventListener("click", async () => {
    const on = btn.getAttribute("aria-pressed") !== "true";
    sel.value = String(on);
    btn.setAttribute("aria-pressed", String(on));
    try { await persist(true); } catch (_) {}
  });
}
bindToggle("#autoToggle", "#autoTranslate");
bindToggle("#selectionToggle", "#selectionEnabled");

["#model", "#baseUrl", "#targetLang", "#uiLang"].forEach((sel) => {
  const el = $(sel);
  if (!el) return;
  el.addEventListener("input", () => { renderEffective(); scheduleSave(); });
  el.addEventListener("change", () => { renderEffective(); scheduleSave(0); });
});

// 粘贴 Key 后即使不点保存/不失焦，也会在 800ms 后自动写入
$("#apiKey").addEventListener("input", () => {
  connState = "idle";
  renderPill();
  renderEffective();
  scheduleSave(800);
});
$("#apiKey").addEventListener("change", () => {
  connState = "idle";
  renderPill();
  scheduleSave(0);
});

if ($("#fallbackProvider")) {
  $("#fallbackProvider").addEventListener("change", () => {
    setFallbackProvider($("#fallbackProvider").value);
    scheduleSave(0);
  });
}
["#fallbackEnabled", "#fallbackModel", "#fallbackBaseUrl", "#fallbackApiKey"].forEach((sel) => {
  const el = $(sel);
  if (!el) return;
  el.addEventListener("input", () => scheduleSave());
  el.addEventListener("change", () => scheduleSave(0));
});
if ($("#fallbackTest")) {
  $("#fallbackTest").addEventListener("click", testFallback);
}

$("#saveBtn").addEventListener("click", saveAndTest);

$("#clearKey").addEventListener("click", async () => {
  $("#apiKey").value = "";
  connState = "idle";
  await chrome.storage.local.set({ butea_settings: Object.assign(readForm(), { apiKey: "" }) });
  $("#testStatus").textContent = "";
  $("#testStatus").className = "status";
  renderUI();
  toast(tl("已清除本机保存的 Key"));
});

const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || "");
$("#kbdPage").textContent = IS_MAC ? "⌘⇧Y" : "Alt+T";
$("#kbdSel").textContent = IS_MAC ? "⌘⇧E" : "Ctrl+Shift+E";
$("#shortcutsBtn").addEventListener("click", () => chrome.tabs.create({ url: "chrome://extensions/shortcuts" }));

document.getElementById("craftedVer").textContent = "v" + chrome.runtime.getManifest().version;
load();
