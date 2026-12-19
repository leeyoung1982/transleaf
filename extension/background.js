/* Butea Translate — background service worker (MV3)
 * 所有模型请求都在这里发出：扩展的 host_permissions 让它不受页面 CORS 限制。
 */
if (typeof tl === "undefined") importScripts("i18n/en.js", "i18n/zh-TW.js", "i18n/ja.js", "i18n/ko.js", "i18n/es.js", "i18n/de.js", "i18n/fr.js", "i18n/pt.js", "i18n/ru.js", "i18n.js");

const DEFAULTS = {
  provider: "qwen-mt-cn",
  apiKey: "",
  model: "qwen-mt-flash",
  baseUrl: "https://maas.qianwenaiapi.com/compatible-mode/v1",
  targetLang: tlDefaultTarget(),
  mode: "bilingual",
  autoTranslate: false,
  selectionEnabled: true,
  siteAuto: {},
  // 备选模型：主模型失败（断网/5xx/超时/限流）时自动接管
  fallbackEnabled: false,
  fallbackProvider: "qwen-mt-cn",
  fallbackApiKey: "",
  fallbackModel: "qwen-mt-flash",
  fallbackBaseUrl: "https://maas.qianwenaiapi.com/compatible-mode/v1",
};

const PRESETS = {
  "qwen-mt": { model: "qwen-mt-flash", url: "https://dashscope.aliyuncs.com/compatible-mode/v1" },
  "qwen-mt-cn": { model: "qwen-mt-flash", url: "https://maas.qianwenaiapi.com/compatible-mode/v1" },
  "qwen-mt-intl": { model: "qwen-mt-flash", url: "https://ap-southeast-1.maas.qwencloudapi.com/compatible-mode/v1" },
  "deepseek": { model: "deepseek-chat", url: "https://api.deepseek.com/v1" },
  "openai": { model: "gpt-5-mini", url: "https://api.openai.com/v1" },
  "gemini": { model: "gemini-3-flash-preview", url: "https://generativelanguage.googleapis.com/v1beta/openai" },
  "anthropic": { model: "claude-haiku-4-5", url: "https://api.anthropic.com" },
  "ollama": { model: "qwen3:8b", url: "http://localhost:11434/v1" },
  "chrome-builtin": { model: "chrome", url: "" },
  "deepl": { model: "deepl", url: "https://api.deepl.com" },
};

const builtinOk = () => typeof Translator !== "undefined";
// 用"只翻译、不解释"的简单提示词逐段调用的翻译专用模型
const isPlainMT = (p) => p.provider === "local-hy" || p.provider === "mt-custom";
const isLocalProvider = (p) => p === "local-hy" || p === "ollama";


/* ---------------- settings ---------------- */
async function getSettings() {
  const data = await chrome.storage.local.get("butea_settings");
  const s = Object.assign({}, DEFAULTS, data.butea_settings || {});
  // 常见手误：maas.qianwenai.com 少了 "api"，这个域名不存在
  const fix = (u) => (u ? String(u).replace(/\/\/maas\.qianwenai\.com(?=\/|$)/i, "//maas.qianwenaiapi.com") : u);
  if (s.baseUrl) s.baseUrl = fix(s.baseUrl);
  if (s.fallbackBaseUrl) s.fallbackBaseUrl = fix(s.fallbackBaseUrl);
  return s;
}

chrome.runtime.onInstalled.addListener(async (details) => {
  const data = await chrome.storage.local.get("butea_settings");
  const builtin = { provider: "chrome-builtin", model: PRESETS["chrome-builtin"].model, baseUrl: "" };
  const s = data.butea_settings;
  if (!s) {
    await chrome.storage.local.set({ butea_settings: Object.assign({}, DEFAULTS, builtinOk() ? builtin : {}) });
  } else if (builtinOk() && !s.apiKey && !tlKeyless(s.provider) && !(s.fallbackEnabled && usableProfile(profileOf(s, "fallback")))) {
    // 装了但一直没填 Key 的用户：升级后直接能用
    await chrome.storage.local.set({ butea_settings: Object.assign({}, s, builtin) });
  }
  if (details.reason === "install") chrome.runtime.openOptionsPage();
  sweepCache(true).catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  sweepCache().catch(() => {});
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "toggle-translate") return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.id) chrome.tabs.sendMessage(tab.id, { type: "toggle" }).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return false;
  if (msg.type === "open-options") {
    chrome.runtime.openOptionsPage();
    sendResponse({ ok: true });
    return false;
  }
  return false;
});

/* ---------------- port / session ---------------- */
chrome.runtime.onConnect.addListener((port) => {
  if (port.name === "butea-selection") {
    handleSelectionPort(port);
    return;
  }
  if (port.name !== "butea-translate") return;

  const ctx = { cancelled: false, controller: null, signal: null };
  const abort = () => {
    ctx.cancelled = true;
    if (ctx.controller) ctx.controller.abort();
  };
  port.onDisconnect.addListener(abort);

  port.onMessage.addListener((msg) => {
    if (msg.type === "cancel") {
      abort();
      return;
    }
    if (msg.type === "start") {
      ctx.controller = new AbortController();
      ctx.signal = ctx.controller.signal;
      runSession(port, msg, ctx).catch(async (e) => {
        let meta = "";
        try {
          const s = await getSettings();
          let host = s.baseUrl || "";
          try { host = new URL(s.baseUrl).host; } catch (_) {}
          if (s.provider !== "chrome-builtin") meta = tl("\n（模型：{0} @ {1}）", s.model || "?", host);
          chrome.storage.local.set({
            butea_last_error: {
              message: explainError(e),
              detail: e && e.message,
              model: s.model,
              baseUrl: s.baseUrl,
              at: Date.now(),
            },
          }).catch(() => {});
        } catch (_) {}
        post(port, { type: "error", message: explainError(e) + meta });
      });
    }
  });
});

function post(port, msg) {
  try { port.postMessage(msg); } catch (_) { /* port closed */ }
}

/* ---------------- 主模型 / 备选模型 ---------------- */
// 记一笔"上次实际是谁翻的"，设置页会显示，排查时不用靠猜
function recordUsed(profile, used) {
  try {
    chrome.storage.local.set({
      butea_last_used: {
        label: priceFor(profile).label,
        model: profile.model,
        provider: profile.provider,
        used: used || "primary",
        at: Date.now(),
      },
    }).catch(() => {});
  } catch (_) {}
}

function profileOf(settings, which) {
  if (which === "fallback") {
    const provider = settings.fallbackProvider || "qwen-mt-cn";
    // 千问的默认地址只给千问用，别的服务没填地址时不能把 Key 和正文发到千问
    const qwen = provider.startsWith("qwen-mt");
    return {
      provider,
      apiKey: settings.fallbackApiKey || "",
      model: settings.fallbackModel || (qwen ? "qwen-mt-flash" : ""),
      baseUrl: settings.fallbackBaseUrl || (qwen ? "https://maas.qianwenaiapi.com/compatible-mode/v1" : ""),
    };
  }
  return {
    provider: settings.provider,
    apiKey: settings.apiKey,
    model: settings.model,
    baseUrl: settings.baseUrl,
  };
}

function usableProfile(p) {
  if (p.provider === "chrome-builtin") return builtinOk();
  if (p.provider !== "deepl" && !p.baseUrl) return false;
  return !!p.model && (!!p.apiKey || tlKeyless(p.provider));
}

// 本地模型挂了之后别每次划词都白等一轮：失败一次就冷却 60 秒，期间直接走备选
const LOCAL_COOLDOWN_MS = 60 * 1000;
let localDownUntil = 0;

async function localBreakerOpen(profile) {
  if (!isLocalProvider(profile.provider)) return false;
  if (Date.now() < localDownUntil) return true;
  try {
    const got = await chrome.storage.session.get("local_down_until");
    const until = (got && got.local_down_until) || 0;
    if (Date.now() < until) { localDownUntil = until; return true; }
  } catch (_) { /* storage.session 不可用时退化为内存 */ }
  return false;
}

function markLocalDown() {
  localDownUntil = Date.now() + LOCAL_COOLDOWN_MS;
  try { chrome.storage.session.set({ local_down_until: localDownUntil }); } catch (_) {}
}

function markLocalUp() {
  localDownUntil = 0;
  try { chrome.storage.session.set({ local_down_until: 0 }); } catch (_) {}
}

// 交给具体协议实现：Qwen-MT 专用 / 本地 llama.cpp / 通用 OpenAI 兼容
async function runProvider(profile, pending, target, port, ctx, usage) {
  if (await localBreakerOpen(profile)) {
    const e = new Error("LOCAL_DOWN");
    e.localDown = true;
    throw e;
  }
  const price = priceFor(profile);
  try {
    let out;
    if (profile.provider === "chrome-builtin") out = await runBuiltin(profile, pending, target, port, ctx);
    else if (profile.provider === "deepl") out = await runDeepL(profile, pending, target, port, ctx, usage, price);
    else if (isQwenMT(profile)) out = await runQwen(profile, pending, target, port, ctx, usage, price);
    else if (isPlainMT(profile)) out = await runLocal(profile, pending, target, port, ctx, usage, price);
    else out = await runGeneral(profile, pending, target, port, ctx, usage, price);
    if (isLocalProvider(profile.provider)) markLocalUp();
    return out;
  } catch (e) {
    if (isLocalProvider(profile.provider) && !e.localDown) markLocalDown();
    throw e;
  }
}

// 记录哪些段落已经拿到最终译文，备选接管时只补没拿到的。
// 同一段文字只请求一次：拿到 final 后把结果同步给页内其它相同段落。
function recordPort(port, doneSet, aliasMap) {
  return {
    postMessage(msg) {
      const skip = msg && msg.type === "skip";
      if (skip || (msg && msg.type === "seg" && msg.final)) {
        doneSet.add(msg.index);
        const aliases = aliasMap && aliasMap.get(msg.index);
        if (aliases) {
          for (const i of aliases) {
            doneSet.add(i);
            post(port, skip ? { type: "skip", index: i } : { type: "seg", index: i, text: msg.text, cached: true, final: true });
          }
        }
      }
      post(port, msg);
    },
  };
}

/* ---------------- selection translation ---------------- */
function handleSelectionPort(port) {
  let controller = null;
  let cancelled = false;
  const abort = () => {
    cancelled = true;
    if (controller) controller.abort();
  };
  port.onDisconnect.addListener(abort);

  port.onMessage.addListener((msg) => {
    if (msg.type === "cancel") {
      abort();
      return;
    }
    if (msg.type !== "start") return;
    controller = new AbortController();
    runSelection(port, msg, { cancelled: () => cancelled, signal: controller.signal }).catch(async (e) => {
      try {
        const s = await getSettings();
        chrome.storage.local.set({
          butea_last_error: {
            message: explainError(e),
            detail: e && e.message,
            model: s.model,
            baseUrl: s.baseUrl,
            at: Date.now(),
          },
        }).catch(() => {});
      } catch (_) {}
      post(port, { type: "error", message: explainError(e) });
    });
  });
}

async function runSelection(port, msg, ctx) {
  const settings = await getSettings();
  const primary = profileOf(settings, "primary");
  const fallback = profileOf(settings, "fallback");
  const same = (a, b) => a.provider === b.provider && a.model === b.model && a.baseUrl === b.baseUrl;
  const canFallback = !!settings.fallbackEnabled && usableProfile(fallback) && !same(primary, fallback);
  if (!usableProfile(primary) && !canFallback) throw new Error("NO_KEY");

  const text = String(msg.text || "").trim().slice(0, 3000);
  if (!text) throw new Error("EMPTY_TRANSLATION");

  const target = msg.targetLang || settings.targetLang || tlDefaultTarget();
  const keyFor = (p) => cacheKey("sel|" + text, target, p.model, p.provider);

  if (usableProfile(primary)) {
    const c = await cacheGetMany([keyFor(primary)]);
    if (c[0] && c[0].text) {
      post(port, { type: "delta", text: c[0].text });
      post(port, {
        type: "done", cost: 0, cached: true,
        used: "primary", model: primary.model, label: priceFor(primary).label,
        provider: primary.provider, ms: 0,
      });
      return;
    }
  }

  let acc = "";
  const onDelta = (d) => {
    if (ctx.cancelled()) return;
    acc += d;
    post(port, { type: "delta", text: d });
  };

  const tryOnce = async (profile) => {
    acc = "";
    await retryRateLimit(async () => {
      acc = "";
      if (profile.provider === "chrome-builtin") {
        onDelta(await builtinOne(text, target, ctx.signal));
      } else if (profile.provider === "deepl") {
        onDelta((await callDeepL(profile, [text], target, ctx.signal, SELECTION_TIMEOUT_MS))[0] || "");
      } else if (isQwenMT(profile)) {
        await callQwen(profile, text, tlLangName(target), onDelta, ctx.signal, SELECTION_TIMEOUT_MS);
      } else {
        await callGeneral(profile, selectionPrompt(target), text, onDelta, ctx.signal, SELECTION_TIMEOUT_MS);
      }
    });
  };

  const startedAt = Date.now();
  let served = primary;
  let fellBack = false;

  const primaryUsable = usableProfile(primary);
  const breakerOpen = primaryUsable && await localBreakerOpen(primary);

  if (!primaryUsable || breakerOpen) {
    if (!canFallback) throw new Error("LOCAL_DOWN");
    served = fallback;
    fellBack = true;
    post(port, {
      type: "notice",
      text: primaryUsable
        ? tl("本地模型刚失败过，这次直接用备选：{0}", priceFor(fallback).label)
        : tl("主模型未配置，使用备选：{0}", priceFor(fallback).label),
    });
    await tryOnce(fallback);
  } else {
    try {
      await tryOnce(primary);
      if (isLocalProvider(primary.provider)) markLocalUp();
    } catch (e) {
      if (ctx.cancelled()) throw e;
      if (isLocalProvider(primary.provider)) markLocalDown();
      if (!canFallback) throw e;
      served = fallback;
      fellBack = true;
      console.warn("[Butea] 划词主模型失败，切备选：", e && e.message);
      post(port, { type: "reset" });   // 主模型可能已经吐了一半，先清空再重来
      post(port, { type: "notice", text: tl("主模型失败，已切换到备选：{0}", priceFor(fallback).label) });
      await tryOnce(fallback);
    }
  }

  const out = acc.trim();
  if (!out) throw new Error("EMPTY_TRANSLATION");
  await cacheSet(keyFor(served), out);

  const inT = estimateIn(text);
  const outT = estimateOut(out);
  const price = priceFor(served);
  const cost = price.perChar != null ? text.length / 1e6 * price.perChar : costOf(inT, outT, price);
  await addUsage(cost, inT, outT);
  recordUsed(served, fellBack ? "fallback" : "primary");
  post(port, {
    type: "done",
    cost,
    cached: false,
    used: fellBack ? "fallback" : "primary",
    model: served.model,
    label: priceFor(served).label,
    provider: served.provider,
    ms: Date.now() - startedAt,
  });
}

function selectionPrompt(target) {
  return [
    "You are a professional translator. Translate the user's text into " + tlLangPrompt(target) + ". Detect the source language yourself.",
    "Output only the translation. No quotes, labels, explanations or markdown.",
    "Preserve the tone, names, numbers, code and URLs.",
  ].join("\n");
}

async function runSession(port, msg, ctx) {
  const settings = await getSettings();
  const primary = profileOf(settings, "primary");
  const fallback = profileOf(settings, "fallback");
  const canFallback = !!settings.fallbackEnabled && usableProfile(fallback) &&
    !(fallback.provider === primary.provider && fallback.model === primary.model && fallback.baseUrl === primary.baseUrl);

  if (!usableProfile(primary) && !canFallback) throw new Error("NO_KEY");

  const target = msg.targetLang || settings.targetLang || tlDefaultTarget();
  const texts = (msg.texts || []).filter((t) => typeof t === "string" && t.trim());
  if (!texts.length) {
    post(port, { type: "done", stats: { translated: 0, cached: 0, cost: 0, inTok: 0, outTok: 0 } });
    return;
  }

  const done = new Set();
  const aliasMap = new Map();          // 段落下标 -> 同样的文本还出现在哪些下标
  const paced = recordPort(port, done, aliasMap);
  const usage = { inTok: 0, outTok: 0, cost: 0 };
  let used = "primary";
  let notice = "";

  // 页内去重：同一段文字出现多次（导航、免责声明、重复列表项）只请求一次，
  // 其它位置复用结果。缓存也只按唯一文本查，避免重复开事务。
  const uniqTexts = [];
  const indexGroups = new Map();
  texts.forEach((text, i) => {
    let group = indexGroups.get(text);
    if (!group) { group = []; indexGroups.set(text, group); uniqTexts.push(text); }
    group.push(i);
  });

  const keys = uniqTexts.map((t) => cacheKey(t, target, primary.model, primary.provider));
  const cached = await cacheGetMany(keys);
  const cacheByText = new Map();
  uniqTexts.forEach((t, i) => cacheByText.set(t, cached[i]));

  const pending = [];
  const pendingByText = new Map();
  let cachedCount = 0;
  texts.forEach((text, i) => {
    const hit = cacheByText.get(text);
    if (hit && hit.text) {
      post(paced, { type: "seg", index: i, text: hit.text, cached: true });
      cachedCount++;
      return;
    }
    const leader = pendingByText.get(text);
    if (leader) {
      leader.aliases.push(i);
      aliasMap.set(leader.index, leader.aliases);
      return;
    }
    const item = { index: i, text, key: cacheKey(text, target, primary.model, primary.provider), aliases: [] };
    pendingByText.set(text, item);
    pending.push(item);
  });

  const primaryUsable = usableProfile(primary);
  if (pending.length && !ctx.cancelled && primaryUsable) {
    try {
      await runProvider(primary, pending, target, paced, ctx, usage);
    } catch (e) {
      if (ctx.cancelled) throw e;
      if (!canFallback) throw e;
      const rest = pending.filter((it) => !done.has(it.index));
      console.warn("[Butea] 主模型失败，尝试备选：", e && e.message);
      if (!rest.length) throw e;
      // 备选模型有独立的缓存键，先查一遍再补翻
      const fbKeys = rest.map((it) => cacheKey(it.text, target, fallback.model, fallback.provider));
      const fbCached = await cacheGetMany(fbKeys);
      const todo = [];
      rest.forEach((it, k) => {
        if (fbCached[k] && fbCached[k].text) {
          post(paced, { type: "seg", index: it.index, text: fbCached[k].text, cached: true });
          cachedCount++;
        } else {
          it.key = fbKeys[k];
          todo.push(it);
        }
      });
      if (todo.length) {
        used = "fallback";
        notice = tl("主模型失败，已切换到备选：{0}", priceFor(fallback).label);
        post(port, { type: "notice", text: notice });
        await runProvider(fallback, todo, target, paced, ctx, usage);
      }
    }
  } else if (pending.length && !primaryUsable && canFallback) {
    // 主模型没配 Key，直接走备选
    used = "fallback";
    notice = tl("主模型未配置，使用备选：{0}", priceFor(fallback).label);
    post(port, { type: "notice", text: notice });
    const fbKeys = pending.map((it) => cacheKey(it.text, target, fallback.model, fallback.provider));
    const fbCached = await cacheGetMany(fbKeys);
    const todo = [];
    pending.forEach((it, k) => {
      if (fbCached[k] && fbCached[k].text) {
        post(paced, { type: "seg", index: it.index, text: fbCached[k].text, cached: true });
        cachedCount++;
      } else { it.key = fbKeys[k]; todo.push(it); }
    });
    if (todo.length) await runProvider(fallback, todo, target, paced, ctx, usage);
  }

  await addUsage(usage.cost, usage.inTok, usage.outTok);
  recordUsed(used === "fallback" ? fallback : primary, used);

  // 复用的重复段落不应算翻译量，但确实是"零成本拿到"的段数
  let aliasServed = 0;
  aliasMap.forEach((arr, leader) => { if (done.has(leader)) aliasServed += arr.length; });

  post(port, {
    type: "done",
    used,
    stats: {
      translated: Math.max(0, done.size - aliasServed),
      cached: cachedCount + aliasServed,
      cost: usage.cost,
      inTok: usage.inTok,
      outTok: usage.outTok,
    },
  });
}

/* ---------------- Chrome 内置翻译（本机运行，不联网） ---------------- */
const builtinTranslators = new Map();
let builtinDetector = null;

async function builtinDetect(text) {
  let code = "";
  if (typeof LanguageDetector !== "undefined") {
    try {
      if (!builtinDetector) {
        builtinDetector = (async () =>
          (await LanguageDetector.availability()) === "available" ? LanguageDetector.create() : null)();
      }
      const d = await builtinDetector;
      const top = d && (await d.detect(text))[0];
      if (top && top.detectedLanguage !== "und" && top.confidence >= 0.5) code = top.detectedLanguage;
    } catch (_) { builtinDetector = null; }
  }
  if (!code) code = tlGuessLang(text);
  // 两种中文靠字形分，检测器只说"中文"
  if (/^zh/i.test(code)) code = tlGuessLang(text) === "zh-Hant" ? "zh-Hant" : "zh";
  return code;
}

// 语言包只能在有用户点击的页面里下载，后台这里遇到没下载的就报出去
async function builtinTranslator(src, tgt) {
  const key = src + ">" + tgt;
  let t = builtinTranslators.get(key);
  if (t) return t;
  const pair = { sourceLanguage: src, targetLanguage: tgt };
  const state = await Translator.availability(pair);
  if (state !== "available") {
    const e = new Error(state === "unavailable" ? "BUILTIN_UNSUPPORTED" : "NEED_PACK");
    e.pair = key;
    throw e;
  }
  t = await Translator.create(pair);
  builtinTranslators.set(key, t);
  return t;
}

// 中文、日文译文里句号后面会多出空格
function builtinTidy(out, tgt) {
  out = (out || "").trim();
  return /^(zh|ja)/.test(tgt) ? out.replace(/([。！？；：，、])[ \t]+/g, "$1") : out;
}

async function builtinOne(text, target, signal) {
  if (!builtinOk()) throw new Error("BUILTIN_MISSING");
  const tgt = tlLangBcp(target);
  const src = await builtinDetect(text);
  if (!src) throw new Error("BUILTIN_UNKNOWN_LANG");
  if (src === tgt) return text;
  const t = await builtinTranslator(src, tgt);
  return builtinTidy(await t.translate(text, { signal }), tgt);
}

async function runBuiltin(profile, pending, target, port, ctx) {
  if (!builtinOk()) throw new Error("BUILTIN_MISSING");
  const tgt = tlLangBcp(target);
  // 短句（导航、按钮）单独判断不准，用整批文字的主要语言
  const main = await builtinDetect(pending.map((it) => it.text).join("\n").slice(0, 3000));
  const failed = [];
  let ok = 0;
  let firstError = null;

  for (const item of pending) {
    if (ctx.cancelled) return;
    const src = (item.text.length >= 60 && (await builtinDetect(item.text))) || main;
    if (src === tgt) { post(port, { type: "skip", index: item.index }); continue; }
    try {
      if (!src) throw new Error("BUILTIN_UNKNOWN_LANG");
      const t = await builtinTranslator(src, tgt);
      const out = builtinTidy(await t.translate(item.text, { signal: ctx.signal }), tgt);
      if (!out) throw new Error("EMPTY_TRANSLATION");
      await cacheSet(item.key, out);
      post(port, { type: "seg", index: item.index, text: out, final: true });
      ok++;
    } catch (e) {
      if (ctx.cancelled || e.name === "AbortError") return;
      if (!firstError) firstError = e;
      failed.push(item);
    }
  }
  // 一段都没翻成：整体报错（交给备选或提示下载语言包）；只是个别段落不行就跳过
  if (!ok && firstError) throw firstError;
  failed.forEach((item) => post(port, { type: "skip", index: item.index }));
}

/* ---------------- DeepL ---------------- */
const DEEPL_TARGETS = { "zh": "ZH-HANS", "zh-Hant": "ZH-HANT", "en": "EN-US", "pt": "PT-BR" };

function deeplUrl(profile) {
  let base = (profile.baseUrl || "").trim().replace(/\/+$/, "").replace(/\/v2(\/translate)?$/, "");
  // 免费版 Key 以 :fx 结尾，用的是另一个域名
  if (!base || /^https:\/\/api(-free)?\.deepl\.com$/i.test(base)) {
    base = /:fx$/.test(profile.apiKey || "") ? "https://api-free.deepl.com" : "https://api.deepl.com";
  }
  return base + "/v2/translate";
}

async function callDeepL(profile, texts, target, signal, timeoutMs = REQUEST_TIMEOUT_MS) {
  const code = tlLangBcp(target);
  const link = makeTimeoutSignal(signal, timeoutMs);
  try {
    let res;
    try {
      res = await fetch(deeplUrl(profile), {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "DeepL-Auth-Key " + profile.apiKey },
        body: JSON.stringify({ text: texts, target_lang: DEEPL_TARGETS[code] || code.toUpperCase() }),
        signal: link.signal,
      });
    } catch (e) {
      if (link.timedOut()) throw timeoutError(timeoutMs);
      if (e.name === "AbortError") throw e;
      throw new Error("NETWORK:" + ((e && (e.message || e.name)) || "fetch failed"));
    }
    if (!res.ok) {
      const err = new ApiError(res.status, await res.text().catch(() => ""));
      err.service = "deepl";
      throw err;
    }
    const j = await res.json().catch(() => null);
    return ((j && j.translations) || []).map((t) => (t && t.text) || "");
  } finally {
    link.done();
  }
}

async function runDeepL(profile, pending, target, port, ctx, usage, price) {
  const batches = [];
  let cur = [];
  let chars = 0;
  for (const item of pending) {
    if (cur.length && (cur.length >= 20 || chars + item.text.length > 8000)) {
      batches.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(item);
    chars += item.text.length;
  }
  if (cur.length) batches.push(cur);

  await mapLimit(batches, 2, async (batch) => {
    if (ctx.cancelled) return;
    let outs;
    try {
      outs = await retryRateLimit(() => callDeepL(profile, batch.map((it) => it.text), target, ctx.signal));
    } catch (e) {
      if (ctx.cancelled || e.name === "AbortError") return;
      throw e;
    }
    if (ctx.cancelled) return;
    for (let k = 0; k < batch.length; k++) {
      const item = batch[k];
      const out = (outs[k] || "").trim();
      if (!out) continue;
      await cacheSet(item.key, out);
      post(port, { type: "seg", index: item.index, text: out, final: true });
      usage.inTok += estimateIn(item.text);
      usage.outTok += estimateOut(out);
      usage.cost += item.text.length / 1e6 * price.perChar;
    }
    if (outs.length !== batch.length) throw new Error("EMPTY_TRANSLATION");
  });
}

/* ---------------- Qwen-MT dedicated adapter ---------------- */
function isQwenMT(s) {
  return (s.provider || "").indexOf("qwen-mt") === 0 || /^qwen-mt/i.test(s.model || "");
}

async function runQwen(settings, pending, target, port, ctx, usage, price) {
  const targetName = tlLangName(target);

  // Qwen-MT 没有 JSONL，但会保留空行：把 3–5 段合成一次请求，降低 RPM 压力。
  const batches = [];
  let cur = [];
  let chars = 0;
  for (const item of pending) {
    if (cur.length >= 5 || chars + item.text.length > 3200) {
      if (cur.length) batches.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(item);
    chars += item.text.length;
  }
  if (cur.length) batches.push(cur);

  for (let bi = 0; bi < batches.length; bi++) {
    const batch = batches[bi];
    if (ctx.cancelled) return;

    if (batch.length === 1) {
      await qwenOne(settings, batch[0], targetName, port, ctx, usage, price);
    } else {
      const joined = batch.map((it) => it.text.replace(/\s*\n+\s*/g, " ").trim()).join("\n\n");
      let acc = "";
      let ok = false;
      try {
        await retryRateLimit(async () => {
          acc = "";
          await callQwen(settings, joined, targetName, (d) => { acc += d; }, ctx.signal);
        });
        const parts = acc.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean);
        if (parts.length === batch.length) {
          for (let k = 0; k < batch.length; k++) {
            const item = batch[k];
            const out = parts[k];
            await cacheSet(item.key, out);
            post(port, { type: "seg", index: item.index, text: out, final: true });
            const inT = estimateIn(item.text);
            const outT = estimateOut(out);
            usage.inTok += inT;
            usage.outTok += outT;
            usage.cost += costOf(inT, outT, price);
          }
          ok = true;
        }
      } catch (e) {
        if (ctx.cancelled || isFatalProviderError(e)) throw e;
        // 段数对不上或模型不支持合并：退回逐段
      }
      if (!ok && !ctx.cancelled) {
        for (const item of batch) await qwenOne(settings, item, targetName, port, ctx, usage, price);
      }
    }

    if (ctx.cancelled) return;
    // 只在还有下一批时节流；最后一批不用白等
    if (bi < batches.length - 1) await sleep(120);
  }
}

async function qwenOne(settings, item, targetName, port, ctx, usage, price) {
  let acc = "";
  await retryRateLimit(async () => {
    acc = "";
    await callQwen(settings, item.text, targetName, (d) => { acc += d; }, ctx.signal);
  });
  if (ctx.cancelled) return;

  const out = acc.trim();
  if (!out) throw new Error("QWEN_EMPTY");
  await cacheSet(item.key, out);
  post(port, { type: "seg", index: item.index, text: out, final: true });

  const inT = estimateIn(item.text);
  const outT = estimateOut(out);
  usage.inTok += inT;
  usage.outTok += outT;
  usage.cost += costOf(inT, outT, price);
}

function isRateLimit(e) {
  return e instanceof ApiError && e.status === 429;
}

async function retryRateLimit(fn, max = 2) {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (e) {
      if (!isRateLimit(e) || attempt >= max) throw e;
      attempt++;
      await sleep(1200 * Math.pow(2, attempt - 1));
    }
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/* ---------------- request timeout ---------------- */
// 卡住的请求比报错更糟：界面会一直停在"翻译中…"。给每次模型调用加硬上限，
// 超时按失败处理，交给备选模型或错误提示。
const REQUEST_TIMEOUT_MS = 60 * 1000;
const SELECTION_TIMEOUT_MS = 30 * 1000;

function makeTimeoutSignal(parent, timeoutMs) {
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, timeoutMs);
  const onAbort = () => ctl.abort();
  if (parent) {
    if (parent.aborted) ctl.abort();
    else parent.addEventListener("abort", onAbort, { once: true });
  }
  return {
    signal: ctl.signal,
    timedOut: () => timedOut,
    done() {
      clearTimeout(timer);
      if (parent) parent.removeEventListener("abort", onAbort);
    },
  };
}

function timeoutError(ms) {
  const e = new Error("TIMEOUT");
  e.timeoutMs = ms;
  return e;
}

// 网络/鉴权/限流/超时属于整条链路的问题，应当立刻失败并切备选；
// 单个段落空译文、格式不对则可以跳过这一句，其余继续。
function isFatalProviderError(e) {
  if (!e) return false;
  if (e.name === "AbortError") return false;
  if (e.message === "TIMEOUT" || e.message === "LOCAL_DOWN") return true;
  if (e instanceof ApiError) return true;
  if (e.message === "NO_STREAM") return true;
  if (e.message && e.message.indexOf("NETWORK") === 0) return true;
  return false;
}


async function callQwen(settings, text, targetName, onDelta, signal, timeoutMs = REQUEST_TIMEOUT_MS) {
  const link = makeTimeoutSignal(signal, timeoutMs);
  try {
    const out = await callQwenInner(settings, text, targetName, onDelta, link);
    if (link.timedOut()) throw new Error("TIMEOUT");
    return out;
  } catch (e) {
    if (link.timedOut()) throw timeoutError(timeoutMs);
    if (e.name === "AbortError") return;
    throw e;
  } finally {
    link.done();
  }
}

async function callQwenInner(settings, text, targetName, onDelta, link) {
  const url = normalizeChatUrl(settings.baseUrl);
  const isPlus = /plus/i.test(settings.model);
  const body = {
    model: settings.model,
    messages: [{ role: "user", content: text }],
    translation_options: { source_lang: "auto", target_lang: targetName },
    stream: !isPlus,
  };

  let res;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + settings.apiKey },
      body: JSON.stringify(body),
      signal: link.signal,
    });
  } catch (e) {
    if (e.name === "AbortError") {
      if (link.timedOut()) throw new Error("TIMEOUT");
      return;
    }
    throw new Error("NETWORK:" + ((e && (e.message || e.name)) || "fetch failed"));
  }
  if (!res.ok) throw new ApiError(res.status, await res.text().catch(() => ""));

  if (isPlus) {
    const j = await res.json().catch(() => null);
    const out = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    if (out) onDelta(out);
    return;
  }
  if (!res.body) throw new Error("NO_STREAM");
  await readSSE(res, (j) => {
    const d = j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content;
    if (d) onDelta(d);
  });
}

/* ---------------- General LLM adapter (JSONL batch) ---------------- */
function localPrompt(target) {
  return "You are a professional translator. Translate the user's text into " + tlLangPrompt(target) +
    ". Output ONLY the translation, with no explanations, quotes, or extra text. Preserve line breaks.";
}

async function runLocal(settings, pending, target, port, ctx, usage, price) {
  let fatal = null;
  const failed = [];
  await mapLimit(pending, 2, async (item) => {
    if (ctx.cancelled || fatal) return;
    let acc = "";
    let lastPost = 0;
    try {
      await retryRateLimit(async () => {
        acc = "";
        await callGeneral(settings, localPrompt(target), item.text, (d) => {
          acc += d;
          // 逐 token 刷 UI 会把 postMessage/DOM 打满：流式片段最多 10 次/秒，
          // 最终结果仍会完整发一次 final。
          const now = Date.now();
          if (now - lastPost >= 100 && !fatal) {
            lastPost = now;
            post(port, { type: "seg", index: item.index, text: acc });
          }
        }, ctx.signal);
      });
    } catch (e) {
      if (ctx.cancelled) return;
      if (isFatalProviderError(e)) {
        fatal = e;
        throw e;
      }
      // 单段空译文/格式问题：跳过这一句，其余照常翻；最后交给备选补
      failed.push({ item, error: e });
      return;
    }
    if (ctx.cancelled || fatal) return;
    const out = acc.trim();
    if (!out) {
      failed.push({ item, error: new Error("EMPTY_TRANSLATION") });
      return;
    }
    await cacheSet(item.key, out);
    post(port, { type: "seg", index: item.index, text: out, final: true });
    const inT = estimateIn(item.text);
    const outT = estimateOut(out);
    usage.inTok += inT;
    usage.outTok += outT;
    usage.cost += costOf(inT, outT, price);
  });
  if (fatal) throw fatal;
  if (failed.length) throw failed[0].error;
}

async function runGeneral(settings, pending, target, port, ctx, usage, price) {
  // 8 段一批是行数上限；同时按字符封顶，避免一整批 8×2000 字把输出截断，
  // 导致 JSONL 缺行、整页回填错位。
  const chunks = [];
  let cur = [];
  let chars = 0;
  for (const it of pending) {
    if (cur.length && (cur.length >= 8 || chars + it.text.length > 4000)) {
      chunks.push(cur);
      cur = [];
      chars = 0;
    }
    cur.push(it);
    chars += it.text.length;
  }
  if (cur.length) chunks.push(cur);

  const failures = [];
  let fatal = null;

  const runChunk = async (chunk) => {
    if (ctx.cancelled || fatal) return;
    const user = chunk.map((it, k) => (k + 1) + "|" + it.text).join("\n");
    let acc = "";
    let lineBuf = "";
    const doneIdx = new Set();

    const consume = (line) => {
      let l = line.trim();
      if (!l) return;
      l = l.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
      try {
        const o = JSON.parse(l);
        if (typeof o.i === "number" && typeof o.t === "string") {
          const it = chunk[o.i - 1];
          if (it) {
            post(port, { type: "seg", index: it.index, text: o.t, final: true });
            cacheSet(it.key, o.t);
            doneIdx.add(it.index);
          }
        }
      } catch (_) { /* partial line */ }
    };

    try {
      await retryRateLimit(async () => {
        acc = "";
        lineBuf = "";
        await callGeneral(settings, systemPrompt(target), user, (d) => {
          acc += d;
          lineBuf += d;
          let idx;
          while ((idx = lineBuf.indexOf("\n")) >= 0) {
            const ln = lineBuf.slice(0, idx);
            lineBuf = lineBuf.slice(idx + 1);
            consume(ln);
          }
        }, ctx.signal);
      });
      if (lineBuf.trim()) consume(lineBuf);
      if (ctx.cancelled) return;

      // 模型没按 JSONL 返回时：按行顺序回填
      if (!doneIdx.size && acc.trim()) {
        const lines = acc.split(/\r?\n/)
          .map((x) => x.replace(/^\s*\d+\s*[\.\)、\|:]\s*/, "").trim())
          .filter(Boolean);
        if (lines.length) {
          chunk.forEach((it, k) => {
            if (lines[k]) {
              post(port, { type: "seg", index: it.index, text: lines[k], final: true });
              cacheSet(it.key, lines[k]);
              doneIdx.add(it.index);
            }
          });
        }
      }

      // 只要成功了一部分，就保留已拿到的；缺的抛出去让备选只补缺口，
      // 不再静默留下一堆 pending。
      if (doneIdx.size !== chunk.length) throw new Error("PARTIAL_JSONL");

      const inT = estimateIn(user) + estimateIn(systemPrompt(target));
      const outT = estimateOut(acc);
      usage.inTok += inT;
      usage.outTok += outT;
      usage.cost += costOf(inT, outT, price);
    } catch (e) {
      if (ctx.cancelled) throw e;
      if (isFatalProviderError(e)) { fatal = e; throw e; }
      failures.push(e);
    }
  };

  // 网络请求是并发的，但顺序不敏感：2 路已经能把长页面的墙钟时间砍半，
  // 又不容易撞服务商 RPM。失败时等两个 worker 都收尾再抛，避免备选重复翻。
  try {
    await mapLimit(chunks, 2, runChunk);
  } catch (e) {
    if (!fatal) fatal = e;
  }
  if (fatal) throw fatal;
  if (failures.length) throw failures[0];
}

async function callGeneral(settings, system, user, onDelta, signal, timeoutMs = REQUEST_TIMEOUT_MS) {
  const link = makeTimeoutSignal(signal, timeoutMs);
  try {
    const out = await callGeneralInner(settings, system, user, onDelta, link);
    if (link.timedOut()) throw new Error("TIMEOUT");
    return out;
  } catch (e) {
    if (link.timedOut()) throw timeoutError(timeoutMs);
    if (e.name === "AbortError") return;
    throw e;
  } finally {
    link.done();
  }
}

async function callGeneralInner(settings, system, user, onDelta, link) {
  const isAnthropic = settings.provider === "anthropic";
  const url = isAnthropic ? normalizeMessagesUrl(settings.baseUrl) : normalizeChatUrl(settings.baseUrl);
  const headers = { "Content-Type": "application/json" };
  let body;

  if (isAnthropic) {
    headers["x-api-key"] = settings.apiKey;
    headers["anthropic-version"] = "2023-06-01";
    headers["anthropic-dangerous-direct-browser-access"] = "true";
    body = {
      model: settings.model, max_tokens: 3000, stream: true,
      system, messages: [{ role: "user", content: user }],
    };
  } else {
    headers["Authorization"] = "Bearer " + settings.apiKey;
    body = {
      model: settings.model, max_tokens: 3000, temperature: 0.2, stream: true,
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
    };
  }

  let res;
  try {
    res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: link.signal });
  } catch (e) {
    if (e.name === "AbortError") {
      if (link.timedOut()) throw new Error("TIMEOUT");
      return;
    }
    throw new Error("NETWORK:" + ((e && (e.message || e.name)) || "fetch failed"));
  }

  // GPT-5 / o 系列兼容：max_tokens → max_completion_tokens
  if (!res.ok && !isAnthropic && res.status === 400) {
    const txt = await res.text().catch(() => "");
    if (/max_completion_tokens|max_tokens|temperature|unsupported/i.test(txt)) {
      delete body.max_tokens;
      delete body.temperature;
      body.max_completion_tokens = 3000;
      try {
        res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: link.signal });
      } catch (e) {
        if (e.name === "AbortError") {
          if (link.timedOut()) throw new Error("TIMEOUT");
          return;
        }
        throw new Error("NETWORK:" + ((e && (e.message || e.name)) || "fetch failed"));
      }
      if (!res.ok) throw new ApiError(res.status, await res.text().catch(() => txt));
    } else {
      throw new ApiError(res.status, txt);
    }
  }
  if (!res.ok) throw new ApiError(res.status, await res.text().catch(() => ""));
  if (!res.body) throw new Error("NO_STREAM");

  await readSSE(res, (j) => {
    const d = (j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content)
      || (j.delta && j.delta.text) || "";
    if (d) onDelta(d);
  });
}

async function readSSE(res, onEvent) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  const flush = (ev) => {
    let data = "";
    for (const raw of ev.split(/\r?\n/)) {
      if (raw.startsWith("data:")) data += raw.slice(5).trim();
    }
    if (!data || data === "[DONE]") return;
    let j; try { j = JSON.parse(data); } catch (_) { return; }
    onEvent(j);
  };
  while (true) {
    const r = await reader.read();
    if (r.done) break;
    buf += decoder.decode(r.value, { stream: true });
    const events = buf.split(/\r?\n\r?\n/);
    buf = events.pop() || "";
    for (const ev of events) flush(ev);
  }
  buf += decoder.decode();
  if (buf.trim()) flush(buf);
}

/* ---------------- prompt / urls ---------------- */
function systemPrompt(target) {
  return [
    "You are a professional translator. Translate each numbered source line into " + tlLangPrompt(target) + ". The source may be in any language.",
    "Rules:",
    "- Preserve meaning, tone, names, numbers, code identifiers and URLs.",
    "- Do not add explanations, notes or quotes.",
    "- Keep the same register as the source.",
    "- If a line is already in " + tlLangPrompt(target) + ", return it unchanged.",
    '- Output EXACTLY one JSON object per line: {"i":<number>,"t":"<translation>"}',
    "- No markdown fences, no JSON array, no extra text.",
    "- Translate every line.",
  ].join("\n");
}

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

/* ---------------- cost ---------------- */
function priceFor(s) {
  if (s.provider === "chrome-builtin") return { in: 0, out: 0, label: tl("Chrome 内置翻译") };
  if (isLocalProvider(s.provider)) return { in: 0, out: 0, label: ((s.model || "").split("/").pop() || tl("本地模型")) + tl("（本地）") };
  // DeepL 按字符计费：免费版不花钱，付费版按约 $25 / 百万字符估算
  if (s.provider === "deepl") return { in: 0, out: 0, perChar: /:fx$/.test(s.apiKey || "") ? 0 : 180, label: "DeepL" };
  const m = (s.model || "").toLowerCase();
  if (m.indexOf("hy-mt") >= 0) {
    const small = m.indexOf("1.8b") >= 0;
    return { in: small ? 0.32 : 0.54, out: small ? 1.29 : 2.15, label: (s.model || "").split("/").pop() };
  }
  if (m.indexOf("qwen-mt") >= 0) {
    const intl = /qwencloudapi|dashscope-intl/.test(s.baseUrl || "");
    return intl ? { in: 1.174, out: 3.596, label: "Qwen-MT-Flash" } : { in: 0.7, out: 1.95, label: "Qwen-MT-Flash" };
  }
  if (m.indexOf("deepseek") >= 0) return { in: 1.9, out: 7.9, label: "DeepSeek" };
  if (m.indexOf("gpt-5-mini") >= 0) return { in: 1.8, out: 14.4, label: "GPT-5-mini" };
  if (m.indexOf("gemini") >= 0) return { in: 2.2, out: 18, label: "Gemini" };
  if (m.indexOf("claude") >= 0) return { in: 7.2, out: 36, label: "Claude" };
  return { in: 2, out: 10, label: s.model || "Custom" };
}
function estimateIn(t) { return Math.max(1, Math.round((t || "").length / 4)); }
function estimateOut(t) { return Math.max(1, Math.round((t || "").length / 1.7)); }
function costOf(inT, outT, p) { return inT / 1e6 * p.in + outT / 1e6 * p.out; }

async function addUsage(cost, inTok, outTok) {
  if (!cost && !inTok && !outTok) return;
  try {
    const data = (await chrome.storage.local.get("butea_usage")).butea_usage || {};
    const day = new Date().toISOString().slice(0, 10);
    const d = data[day] || { cost: 0, inTok: 0, outTok: 0, calls: 0 };
    d.cost += cost; d.inTok += inTok; d.outTok += outTok; d.calls += 1;
    data[day] = d;
    const days = Object.keys(data).sort().slice(-30);
    const trimmed = {};
    days.forEach((k) => { trimmed[k] = data[k]; });
    await chrome.storage.local.set({ butea_usage: trimmed });
  } catch (_) { /* ignore */ }
}

/* ---------------- cache (IndexedDB) ---------------- */
let dbPromise = null;
function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open("butea-db", 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains("cache")) req.result.createObjectStore("cache");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}
function cacheKey(text, target, model, provider) {
  return hash(text + "|" + target + "|" + model + "|" + provider) + ":" + text.length;
}
function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
async function cacheGetMany(keys) {
  if (!keys.length) return [];
  try {
    const db = await openDB();
    // 一次事务读完：原来每个 key 开一个事务，长页面一次几十段会很碎
    return await new Promise((resolve) => {
      const out = new Array(keys.length).fill(null);
      const tx = db.transaction("cache", "readonly");
      const store = tx.objectStore("cache");
      keys.forEach((k, i) => {
        const req = store.get(k);
        req.onsuccess = () => { out[i] = req.result || null; };
      });
      tx.oncomplete = () => resolve(out);
      tx.onerror = () => resolve(out);
      tx.onabort = () => resolve(out);
    });
  } catch (_) {
    return keys.map(() => null);
  }
}
/* ---------------- cache housekeeping ---------------- */
// 缓存只解决"同一段不重复花钱"，不需要永久保留：按天数和条数做两层淘汰。
const CACHE_MAX = 12000;                       // 最多留 12000 条
const CACHE_TTL_MS = 90 * 24 * 3600 * 1000;    // 90 天没用过就丢
const CACHE_SWEEP_GAP = 6 * 3600 * 1000;       // 最多 6 小时清一次
let lastSweepAt = 0;
let sweepRunning = null;

async function sweepCache(force) {
  const now = Date.now();
  if (!force && now - lastSweepAt < CACHE_SWEEP_GAP) return { skipped: true };
  if (sweepRunning) return sweepRunning;

  sweepRunning = (async () => {
    lastSweepAt = now;
    const stats = { total: 0, expired: 0, overflow: 0 };
    try {
      const db = await openDB();
      const entries = await new Promise((resolve) => {
        const out = [];
        const req = db.transaction("cache", "readonly").objectStore("cache").openCursor();
        req.onsuccess = () => {
          const cur = req.result;
          if (!cur) return resolve(out);
          out.push({ key: cur.key, ts: (cur.value && cur.value.ts) || 0 });
          cur.continue();
        };
        req.onerror = () => resolve(out);
        req.onabort = () => resolve(out);
      });

      stats.total = entries.length;
      const drop = new Set();
      const alive = [];
      for (const e of entries) {
        if (!e.ts || now - e.ts > CACHE_TTL_MS) drop.add(e.key);
        else alive.push(e);
      }
      // 超额时按最后使用时间裁到 80%，避免每次写都触发清扫
      if (alive.length > CACHE_MAX) {
        alive.sort((a, b) => b.ts - a.ts);
        const keep = Math.floor(CACHE_MAX * 0.8);
        for (const e of alive.slice(keep)) drop.add(e.key);
      }
      stats.expired = entries.length - alive.length;
      stats.overflow = drop.size - stats.expired;
      if (!drop.size) return stats;

      await new Promise((resolve) => {
        const tx = db.transaction("cache", "readwrite");
        const store = tx.objectStore("cache");
        drop.forEach((k) => store.delete(k));
        tx.oncomplete = resolve;
        tx.onerror = resolve;
        tx.onabort = resolve;
      });
      return stats;
    } catch (_) {
      return stats;
    } finally {
      sweepRunning = null;
    }
  })();

  return sweepRunning;
}

async function cacheSet(key, text) {
  try {
    const db = await openDB();
    const tx = db.transaction("cache", "readwrite");
    tx.objectStore("cache").put({ text, ts: Date.now() }, key);
    await new Promise((resolve) => {
      tx.oncomplete = resolve;
      tx.onerror = resolve;
      tx.onabort = resolve;
    });
    if (Date.now() - lastSweepAt > CACHE_SWEEP_GAP) sweepCache().catch(() => {});
  } catch (_) { /* ignore */ }
}

/* ---------------- misc ---------------- */
class ApiError extends Error {
  constructor(status, body) {
    super("HTTP " + status);
    this.status = status;
    this.body = body || "";
  }
}

function explainError(e) {
  if (!e) return tl("未知错误");
  if (e.name === "AbortError") return tl("已取消");
  if (e.message === "NO_KEY") return tl("还没有配置 API Key：点扩展图标 → 设置，填一个 Key。");
  if (e.message === "NO_STREAM") return tl("服务商没有返回流式响应。");
  if (e.message === "QWEN_EMPTY") return tl("Qwen-MT 返回为空：检查模型名与 target_lang。");
  if (e.message === "EMPTY_TRANSLATION") return tl("翻译结果为空：换一段文字，或换模型试试。");
  if (e.message === "TIMEOUT") {
    const sec = Math.round((e.timeoutMs || REQUEST_TIMEOUT_MS) / 1000);
    return tl("请求超时：模型 {0} 秒没有响应，已放弃这一段。检查网络/本地服务，或换模型试试。", sec);
  }
  if (e.message === "NEED_PACK") return tl("Chrome 内置翻译还没有下载这种语言的语言包：点工具栏上的 Transleaf 图标，再点「翻译本页」就会开始下载。");
  if (e.message === "BUILTIN_UNSUPPORTED") return tl("Chrome 内置翻译不支持这种语言组合：请换一种目标语言，或在设置里改用其他翻译服务。");
  if (e.message === "BUILTIN_UNKNOWN_LANG") return tl("没能判断出原文是哪种语言：请在设置里改用其他翻译服务。");
  if (e.message === "BUILTIN_MISSING") return tl("这个浏览器没有内置翻译功能：请在设置里改用其他翻译服务。");
  if (e.message === "LOCAL_DOWN") return tl("本地模型刚刚失败过，已暂时跳过（60 秒后自动重试）。");
  if (e.message === "NOT_JSONL") return tl("模型没有按约定返回 JSONL：换 DeepSeek/GPT，或改用 Qwen-MT 预设。");
  if (e.message === "PARTIAL_JSONL") return tl("模型只返回了部分段落：成功的已保留，其余交给备选；没有备选请重试一次。");
  if (e.message === "NETWORK") return tl("网络失败：检查 Base URL、代理或网络。");
  if (e.message && e.message.indexOf("NETWORK:") === 0) return tl("网络失败（{0}）：检查 Base URL、代理或网络。", e.message.slice(8));
  if (e instanceof ApiError) {
    if (e.service === "deepl" && e.status === 403) return tl("403：DeepL 的 Key 无效。");
    if (e.service === "deepl" && e.status === 456) return tl("456：DeepL 本月的字符额度已经用完。");
    if (e.status === 401) return tl("401：Key 无效，或与 Base URL 不属于同一平台/地域。");
    if (e.status === 403) return tl("403：无权限，或服务商禁止该调用方式。");
    if (e.status === 404) return tl("404：Base URL 或模型名不对（检查 /v1 路径）。");
    if (e.status === 429) {
      let code = "";
      try { code = JSON.parse(e.body || "{}").error?.code || ""; } catch (_) {}
      return tl("429：请求太快或额度不足{0}。已自动重试；仍失败请等几秒，或检查余额/免费额度。", code ? tl("（{0}）", code) : "");
    }
    if (e.status >= 500) return e.status + tl("：服务商异常，稍后重试。");
    return e.status + "：" + (e.body || "").slice(0, 160);
  }
  return e.message || String(e);
}

async function mapLimit(items, limit, fn) {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const idx = next++;
      await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
}
