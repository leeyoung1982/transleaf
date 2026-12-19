const $ = (s) => document.querySelector(s);
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || "");
const SHORTCUT = IS_MAC ? "⌘⇧Y" : "Alt+T";

let tab = null;
let status = null;
let settings = {};
let packBusy = false;
const hasBuiltin = () => typeof Translator !== "undefined";

function obviousPdfUrl(raw) {
  if (!raw) return "";
  if (raw.startsWith("chrome-extension://")) {
    try {
      const u = new URL(raw);
      const f = u.searchParams.get("file") || u.searchParams.get("url");
      if (f) {
        const decoded = decodeURIComponent(f);
        if (/\.pdf(?:[?#]|$)/i.test(decoded) || /\/pdf\//i.test(decoded)) return decoded;
      }
    } catch (_) {}
    return "";
  }
  if (/\.pdf(?:[?#]|$)/i.test(raw)) return raw;
  if (/^https?:/i.test(raw) && /\/pdf\//i.test(raw)) return raw;
  return "";
}

async function detectPdfFromTab(tab) {
  const raw = (tab && tab.url) || "";
  if (!raw) return "";
  const direct = obviousPdfUrl(raw);
  if (direct) return direct;
  // 普通网页已注入 content script，确定不是 PDF，不再发带 cookie 的探测请求
  if (status && status.supported) return "";
  // 有些 PDF 链接没有 .pdf 后缀（下载接口、签名链接），用 HEAD 看内容类型。
  if (/^https?:/i.test(raw)) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 3000);
    try {
      const res = await fetch(raw, { method: "HEAD", credentials: "include", signal: ctl.signal });
      const type = (res.headers.get("content-type") || "").toLowerCase();
      if (type.includes("application/pdf")) return raw;
    } catch (_) {
      try {
        const res = await fetch(raw, { method: "GET", headers: { Range: "bytes=0-0" }, credentials: "include", signal: ctl.signal });
        const type = (res.headers.get("content-type") || "").toLowerCase();
        if (res.body && res.body.cancel) res.body.cancel().catch(() => {});
        if (type.includes("application/pdf")) return raw;
      } catch (_) {}
    } finally {
      clearTimeout(timer);
    }
  }
  return "";
}

async function init() {
  const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
  tab = t;
  const data = await chrome.storage.local.get("butea_settings");
  settings = data.butea_settings || {};

  $("#targetLang").value = settings.targetLang || tlDefaultTarget();
  setModeUI(settings.mode || "bilingual");
  renderProvider();
  await refreshStatus();
  bindModelMenu();
  setInterval(() => { refreshStatus().catch(() => {}); }, 1000);
  bind();
  setupSiteAuto();
}

// 与划词卡片、设置页显示同一个名字
function modelLabel(s) {
  if (!s) return tl("未选择");
  if (s.provider === "chrome-builtin") return tl("Chrome 内置翻译");
  if (s.provider === "deepl") return "DeepL";
  if (s.provider === "local-hy" || s.provider === "ollama") return ((s.model || "").split("/").pop() || tl("本地模型")) + tl("（本地）");
  if (/qwen-mt/i.test(s.model || "")) return "Qwen-MT-Flash";
  return s.model || tl("未选择");
}

function primaryView(s) {
  return { provider: s.provider, model: s.model, baseUrl: s.baseUrl, apiKey: s.apiKey, slot: "primary" };
}

function fallbackView(s) {
  return {
    provider: s.fallbackProvider, model: s.fallbackModel,
    baseUrl: s.fallbackBaseUrl, apiKey: s.fallbackApiKey, slot: "fallback",
  };
}

function usable(m) {
  if (!m) return false;
  if (m.provider === "chrome-builtin") return hasBuiltin();
  if (m.provider !== "deepl" && !m.baseUrl) return false;
  return !!m.model && (!!m.apiKey || tlKeyless(m.provider));
}

function bindModelMenu() {
  const btn = $("#providerLabel");
  const menu = $("#modelMenu");
  if (!btn || !menu) return;
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
    btn.setAttribute("aria-expanded", String(!menu.hidden));
  });
  const close = () => { menu.hidden = true; btn.setAttribute("aria-expanded", "false"); };
  document.addEventListener("click", (e) => {
    if (menu.hidden) return;
    if (menu.contains(e.target) || btn.contains(e.target)) return;
    close();
  });
  const link = $("#modelSettings");
  if (link) link.addEventListener("click", () => { chrome.runtime.openOptionsPage(); window.close(); });
}

function renderProvider() {
  const el = $("#providerLabel");
  const builtin = settings.provider === "chrome-builtin";
  const primaryOk = usable(primaryView(settings));
  const fb = fallbackView(settings);
  const hasFallback = !!settings.fallbackEnabled && usable(fb);
  const ready = primaryOk || hasFallback;

  $("#setupCard").hidden = ready;
  $("#mainAction").hidden = !ready;
  $("#optionsGroup").classList.toggle("dim", !ready);
  $("#bottomBar").hidden = !ready;
  $("#upgradeHint").hidden = !(builtin && primaryOk);

  el.textContent = "";
  el.append(tl("服务："));
  const b = document.createElement("b");
  b.textContent = modelLabel(primaryOk ? settings : fb);
  el.append(b, " ▾");
  el.title = builtin && primaryOk
    ? tl("在这台电脑上翻译，不联网")
    : primaryOk
    ? (settings.model || "") + " @ " + (settings.baseUrl || "")
    : tl("主服务没有 Key，正在使用备用服务");
  el.setAttribute("aria-expanded", "false");
  renderModelMenu();
}

function renderModelMenu() {
  const list = $("#modelList");
  if (!list) return;
  const items = [];
  const primary = primaryView(settings);
  const fb = fallbackView(settings);
  const primaryOk = usable(primary);
  const fbOk = usable(fb);
  if (primaryOk) {
    items.push({ slot: "primary", label: modelLabel(primary), hint: tl("正在使用"), ok: true, active: true });
    if (fbOk) {
      items.push({ slot: "fallback", label: modelLabel(fb), hint: settings.fallbackEnabled ? tl("备用 · 出错时自动接替") : tl("备用"), ok: true, active: false });
    }
  } else if (fbOk) {
    items.push({ slot: "fallback", label: modelLabel(fb), hint: tl("正在使用"), ok: true, active: true });
  }
  list.innerHTML = "";
  items.forEach((it) => {
    const b = document.createElement("button");
    b.className = "model-item";
    b.type = "button";
    b.dataset.slot = it.slot;
    b.innerHTML = '<span></span><small></small>' + (it.active ? '<span class="tick">✓</span>' : "");
    b.querySelector("span").textContent = it.label;
    b.querySelector("small").textContent = it.hint;
    b.title = it.slot === "primary" ? tl("正在使用的服务") : tl("改用这个服务（原来的变成备用）");
    b.addEventListener("click", () => pickModel(it.slot));
    list.appendChild(b);
  });
  if (items.length < 2) {
    const tip = document.createElement("div");
    tip.className = "menu-title";
    tip.textContent = tl("只连接了一个服务，可以在设置里再加一个备用。");
    list.appendChild(tip);
  }
}

async function pickModel(slot) {
  $("#modelMenu").hidden = true;
  $("#providerLabel").setAttribute("aria-expanded", "false");
  if (slot !== "fallback" || !usable(primaryView(settings))) return;
  const p = primaryView(settings);
  const f = fallbackView(settings);
  const next = Object.assign({}, settings, {
    provider: f.provider, apiKey: f.apiKey, model: f.model, baseUrl: f.baseUrl,
    fallbackProvider: p.provider, fallbackApiKey: p.apiKey,
    fallbackModel: p.model, fallbackBaseUrl: p.baseUrl,
    fallbackEnabled: true,
  });
  await chrome.storage.local.set({ butea_settings: next });
  // 切回本地时清掉熔断，否则要等 60 秒才会真的去试它
  try { await chrome.storage.session.set({ local_down_until: 0 }); } catch (_) {}
  settings = next;
  renderProvider();
  toastMsg(tl("已改用 {0}", modelLabel(settings)));
}

function toastMsg(text) {
  const el = document.createElement("div");
  el.className = "pop-toast";
  el.textContent = text;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1600);
}

async function refreshStatus() {
  if (!tab || !tab.id) return unsupported();
  try {
    status = await chrome.tabs.sendMessage(tab.id, { type: "status" });
  } catch (_) {
    status = null;
  }
  if (!status) return unsupported();
  renderStatus();
}

function unsupported() {
  $("#hint").textContent = tl("这个页面无法翻译。如果刚安装扩展，请刷新页面后再试。");
  $("#toggleBtn").disabled = true;
}

// 内置翻译：这一页的语言还没有语言包时，趁着用户刚点过按钮先把它下载好
async function ensurePack() {
  if (settings.provider !== "chrome-builtin" || !hasBuiltin() || (status && status.active)) return true;
  let sample = null;
  try { sample = await chrome.tabs.sendMessage(tab.id, { type: "sample" }); } catch (_) {}
  if (!sample || !sample.text) return true;

  let src = "";
  try {
    if (typeof LanguageDetector !== "undefined") {
      const top = (await (await LanguageDetector.create()).detect(sample.text))[0];
      if (top && top.detectedLanguage !== "und" && top.confidence >= 0.5) src = top.detectedLanguage;
    }
  } catch (_) {}
  if (!src) src = tlGuessLang(sample.text);
  if (/^zh/i.test(src)) src = tlGuessLang(sample.text) === "zh-Hant" ? "zh-Hant" : "zh";
  const tgt = tlLangBcp(settings.targetLang || tlDefaultTarget());
  if (!src || src === tgt) return true;

  const pair = { sourceLanguage: src, targetLanguage: tgt };
  let state = "";
  try { state = await Translator.availability(pair); } catch (_) {}
  if (state !== "downloadable" && state !== "downloading") return true;

  packBusy = true;
  $("#toggleBtn").disabled = true;
  $("#toggleLabel").textContent = tl("正在下载语言包 {0}%", 0);
  $("#hint").textContent = tl("第一次翻译这种语言，需要下载语言包（约 80 MB）");
  try {
    await Translator.create(Object.assign({
      monitor(m) {
        m.addEventListener("downloadprogress", (e) => {
          $("#toggleLabel").textContent = tl("正在下载语言包 {0}%", Math.round((e.loaded || 0) * 100));
        });
      },
    }, pair));
    return true;
  } catch (e) {
    $("#toggleLabel").textContent = tl("翻译本页");
    $("#hint").textContent = tl("语言包下载失败：{0}", (e && e.message) || "");
    return false;
  } finally {
    packBusy = false;
    $("#toggleBtn").disabled = false;
  }
}

function renderStatus() {
  if (packBusy) return;
  const active = !!(status && status.active);
  const btn = $("#toggleBtn");
  btn.disabled = false;
  btn.classList.toggle("restore", active);
  $("#toggleLabel").textContent = active ? tl("显示原文") : tl("翻译本页");
  const count = (status && status.count) || 0;
  const progress = (status && status.progress) || 0;
  if (!active) {
    $("#hint").textContent = tl("快捷键 {0}", SHORTCUT);
  } else if (count && progress >= count) {
    const cost = (status && status.cost) || 0;
    $("#hint").textContent = cost ? tl("已翻译 {0} 段 · 本次约 ¥{1}", count, cost.toFixed(3)) : tl("已翻译 {0} 段 · 免费", count);
  } else {
    $("#hint").textContent = tl("正在翻译{0}…", count ? " " + progress + "/" + count : "");
  }
  if (status) setModeUI(status.mode || settings.mode || "bilingual");
}

function setModeUI(mode) {
  document.querySelectorAll("#modeSeg button").forEach((b) => {
    b.classList.toggle("on", b.dataset.mode === mode);
  });
}

function siteAutoFor(host) {
  const map = settings.siteAuto || {};
  if (Object.prototype.hasOwnProperty.call(map, host)) return !!map[host];
  return !!settings.autoTranslate;
}

function setSiteAutoUI(on) {
  $("#siteAutoToggle").setAttribute("aria-pressed", String(!!on));
}

function setupSiteAuto() {
  if (!tab || !tab.id || !tab.url) return;
  let host = "";
  try { host = new URL(tab.url).hostname; } catch (_) {}
  if (!host || !/^https?:/i.test(tab.url)) return;
  $("#siteAutoRow").hidden = false;
  $("#siteHost").textContent = host;
  setSiteAutoUI(siteAutoFor(host));

  $("#siteAutoToggle").addEventListener("click", async () => {
    const on = $("#siteAutoToggle").getAttribute("aria-pressed") !== "true";
    const map = Object.assign({}, settings.siteAuto || {}, { [host]: on });
    await saveSettings({ siteAuto: map });
    setSiteAutoUI(on);
    if (on && !(status && status.active) && tab && tab.id) {
      try {
        status = await chrome.tabs.sendMessage(tab.id, { type: "toggle" });
        renderStatus();
      } catch (_) {}
    }
  });
}

async function saveSettings(patch) {
  settings = Object.assign({}, settings, patch);
  await chrome.storage.local.set({ butea_settings: settings });
  renderProvider();
}

function bind() {
  $("#toggleBtn").addEventListener("click", async () => {
    if (!tab || !tab.id || packBusy) return;
    if (!(await ensurePack())) return;
    try {
      status = await chrome.tabs.sendMessage(tab.id, { type: "toggle" });
      renderStatus();
      setTimeout(refreshStatus, 800);
    } catch (_) {
      unsupported();
    }
  });

  $("#modeSeg").addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    setModeUI(b.dataset.mode);
    await saveSettings({ mode: b.dataset.mode });
    if (tab && tab.id) {
      chrome.tabs.sendMessage(tab.id, { type: "setMode", mode: b.dataset.mode }).catch(() => {});
    }
  });

  $("#targetLang").addEventListener("change", async (e) => {
    await saveSettings({ targetLang: e.target.value });
    if (status && status.active && tab && tab.id) {
      await chrome.tabs.sendMessage(tab.id, { type: "restore" }).catch(() => {});
      setTimeout(() => chrome.tabs.sendMessage(tab.id, { type: "toggle" }).catch(() => {}), 200);
    }
  });

  $("#pdfBtn").addEventListener("click", async () => {
    const btn = $("#pdfBtn");
    btn.disabled = true;
    btn.textContent = tl("正在打开…");
    let pdf = "";
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      pdf = await detectPdfFromTab(tab);
    } catch (_) {}
    const url = chrome.runtime.getURL("pdf-reader.html") + (pdf ? "?url=" + encodeURIComponent(pdf) : "");
    chrome.tabs.create({ url });
    window.close();
  });

  $("#optionsBtn").addEventListener("click", () => chrome.runtime.openOptionsPage());
  $("#setupBtn").addEventListener("click", () => { chrome.runtime.openOptionsPage(); window.close(); });
  $("#upgradeBtn").addEventListener("click", () => { chrome.runtime.openOptionsPage(); window.close(); });
}

init();
