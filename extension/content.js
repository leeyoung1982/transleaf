/* Butea Translate — content script
 * 负责：抽取段落 / 注入译文 Shadow DOM / 流式渲染 / 悬停模式 / HUD
 */
(() => {
  if (window.__buteaLoaded) return;
  window.__buteaLoaded = true;
  document.documentElement.setAttribute("data-butea-installed", "1");

  const SELECTOR = "p,li,h1,h2,h3,h4,blockquote,figcaption,td,th,dd,dt";
  const ONLY_SKIP_TAGS = new Set(["LI", "TD", "TH"]);
  function normalizeMode(mode) {
    return mode === "hover" || mode === "translation" ? mode : "bilingual";
  }
  const SKIP = [
    "pre", "code", "script", "style", "noscript", "svg", "canvas",
    "textarea", "input", "select", "nav", "footer", "aside",
    '[role="navigation"]', '[role="complementary"]', '[role="banner"]',
    '[contenteditable=""]', '[contenteditable="true"]',
    '[aria-hidden="true"]',
  ].join(",");

  const state = {
    active: false,
    mode: "bilingual",
    generation: 0,
    ports: new Set(),
    settings: null,
    items: new Map(),
    translated: 0,
    cached: 0,
    cost: 0,
    cachedLive: 0,
    seen: new Set(),
    hudAt: 0,
    hud: null,
    errorBanner: null,
    selectionEnabled: true,
    usedFallback: false,
    selHost: null,
    selPort: null,
    selText: "",
    selCard: null,
    observer: null,
    extraTimer: null,
    extraBusy: false,
  };

  /* ---------------- extraction ---------------- */
  function isVisible(el) {
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || cs.opacity === "0") return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  // 没有足够线索的短句（按钮、标题）按整页的语言来判断；10 秒内复用结果
  let pageLangAt = 0, pageLangVal = "";
  function pageLang() {
    if (Date.now() - pageLangAt < 10000) return pageLangVal;
    pageLangAt = Date.now();
    let sample = "";
    const ps = document.querySelectorAll("p");
    for (let i = 0; i < ps.length && sample.length < 4000; i++) sample += " " + ps[i].textContent;
    pageLangVal = tlDetectLatin(sample) || (document.documentElement.lang || "").toLowerCase().split("-")[0];
    return pageLangVal;
  }

  function isTargetText(text, target) {
    return tlIsTarget(text, target, pageLang);
  }

  function isXPlatform() {
    const h = location.hostname || "";
    if (/(^|\.)x\.com$/i.test(h) || /(^|\.)twitter\.com$/i.test(h)) return true;
    return /^(localhost|127\.0\.0\.1)$/.test(h) &&
      new URLSearchParams(location.search).get("butea_platform") === "x";
  }

  function textHash(s) {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }

  function collect() {
    const target = (state.settings && state.settings.targetLang) || tlDefaultTarget();
    if (!isXPlatform()) return collectGeneric(target);
    const xItems = collectX(target);
    if (xItems.length) return xItems;
    // X 的「文章 / Article」不是 tweetText 结构：退回通用采集，
    // 里面还带 div 兜底（collectLoose），能覆盖没有 <p> 的长文排版。
    return collectGeneric(target);
  }

  // 编辑器渲染的页面（CodeMirror / SilverBullet 等）：正文在 contenteditable 里，
  // 往里面插译文会被编辑器重渲染冲掉，所以整页对照不做，只保留划词。
  function isEditorPage() {
    if (document.querySelector('.cm-editor, .cm-content, .ProseMirror')) return true;
    const vw = window.innerWidth, vh = window.innerHeight;
    const nodes = document.querySelectorAll('[contenteditable="true"], [contenteditable=""]');
    for (const el of nodes) {
      const r = el.getBoundingClientRect();
      if (r.width > vw * 0.4 && r.height > vh * 0.3) return true;   // 占了大半屏才是编辑器
    }
    return false;
  }

  function findMainRoot() {
    const preferred = document.querySelector(
      "main, [role='main'], #main-content, .notion-page-content, .docx-page, .markdown-body, .post-content, .entry-content, .article-content"
    );
    if (preferred && (preferred.innerText || "").trim().length > 300) return preferred;
    let best = null;
    let bestLen = 0;
    document.querySelectorAll("article").forEach((el) => {
      const len = (el.innerText || "").trim().length;
      if (len > bestLen) { best = el; bestLen = len; }
    });
    if (best && bestLen > 300) return best;
    return document.body;
  }

  function getSiteAdapter() {
    const host = location.hostname || "";
    if (/(^|\.)notion\.(so|site)$/i.test(host) || document.querySelector(".notion-page-content")) {
      const root = document.querySelector(".notion-page-content");
      if (root) return { root, selector: "[data-block-id]", leaf: true, fallback: SELECTOR, name: "notion" };
    }
    if (/(^|\.)(feishu\.cn|larksuite\.com|feishu\.net)$/i.test(host)) {
      // 飞书文档/ Wiki：正文行是 .ace-line，滚动容器 .bear-web-x-container；
      // 不是 [data-block-id]，且正文是虚拟滚动，只能翻当前已渲染的行。
      const root = document.querySelector(".bear-web-x-container, .docx-page, #main-content, [data-page-id]") || document.body;
      return { root, selector: ".ace-line", fallback: SELECTOR, name: "feishu" };
    }
    if (/(^|\.)confluence\./i.test(host) || /atlassian\.net$/i.test(host)) {
      const root = document.querySelector("#main-content, .wiki-content") || document.body;
      return { root, selector: SELECTOR, name: "confluence" };
    }
    return null;
  }

  const MAX_CHUNK = 2000;   // 单块送翻译的最大字符数（超过就按句切分，避免被丢弃或被 max_tokens 截断）

  // 按句子边界把长文切成 <= max 的若干段
  function splitText(text, max) {
    if (text.length <= max) return [text];
    const parts = [];
    let cur = "";
    const sentences = text.split(/(?<=[.!?;。！？；])\s+/);
    for (const s of sentences) {
      if (!s) continue;
      if (cur && (cur.length + s.length + 1) > max) { parts.push(cur); cur = s; }
      else cur = cur ? cur + " " + s : s;
      while (cur.length > max) { parts.push(cur.slice(0, max)); cur = cur.slice(max); }
    }
    if (cur) parts.push(cur);
    return parts;
  }

  // 直接挂在元素上的文本（不含子块），用来判断"这个 div 自己就是正文"
  function ownText(el) {
    let t = "";
    for (const n of el.childNodes) if (n.nodeType === 3) t += n.textContent;
    return t.replace(/\s+/g, " ").trim();
  }

  function pushItem(out, el, text, extra) {
    if (!text) return;
    const vh = window.innerHeight;
    const rect = el.getBoundingClientRect();
    const priority = rect.top < vh * 1.3 && rect.bottom > -200 ? 0 : 1;
    const top = rect.top + window.scrollY;
    const parts = splitText(text, MAX_CHUNK);
    parts.forEach((part, i) => {
      out.push(Object.assign({
        el, text: part, priority, top,
        chunkIndex: i, chunkTotal: parts.length,
      }, extra || {}));
    });
  }

  function usable(el, text, target, adapter, usingFallback) {
    if (adapter && adapter.leaf && el.querySelector(adapter.selector)) return false;
    if (el.closest(SKIP)) return false;
    if (el.closest(".butea-host")) return false;
    if ((!adapter || usingFallback) && el.querySelector(SELECTOR)) return false;
    if (text.length < 2) return false;
    if (!/\p{L}/u.test(text)) return false;
    if (isTargetText(text, target)) return false;
    return true;
  }

  // 虚拟滚动站点会复用节点：文本变了先清掉旧译文
  function clearStale(el, text) {
    if (!el.hasAttribute("data-butea-src")) return true;
    const hash = textHash(text);
    if (el.getAttribute("data-butea-hash") === hash && el.__buteaHost && el.__buteaHost.isConnected) return false;
    const next = el.nextElementSibling;
    const oldHost = next && next.classList.contains("butea-host") ? next : el.querySelector(":scope > .butea-host");
    if (oldHost) oldHost.remove();
    if (el.__buteaCleanup) { el.__buteaCleanup(); el.__buteaCleanup = null; }
    el.__buteaHost = null;
    el.__buteaSlots = null;
    el.removeAttribute("data-butea-src");
    el.removeAttribute("data-butea-hash");
    return true;
  }

  function collectGeneric(target) {
    const out = [];
    const adapter = getSiteAdapter();
    const root = adapter ? adapter.root : findMainRoot();
    const selector = adapter ? adapter.selector : SELECTOR;
    let nodes = Array.from(root.querySelectorAll(selector));
    let usingFallback = false;
    if (!nodes.length && adapter && adapter.fallback) {
      nodes = Array.from(root.querySelectorAll(adapter.fallback));
      usingFallback = true;
    }

    nodes.forEach((el) => {
      const text = (el.innerText || "").replace(/\s+/g, " ").trim();
      if (!usable(el, text, target, adapter, usingFallback)) return;
      if (!clearStale(el, text)) return;
      if (!isVisible(el)) return;
      pushItem(out, el, text);
    });

    // 兜底：很多现代站点用 <div> 直接放正文，没有 <p>。
    // 只在常规通道没覆盖到的地方补，规则偏保守，避免把包裹层当正文。
    if (!adapter) {
      // 预先标出"包含常规块级元素"的祖先，避免 collectLoose 对每个候选都做一次
      // querySelector(SELECTOR)（在长页面上这是 O(n²) 的主要来源）。
      const containsBlock = new WeakSet();
      nodes.forEach((el) => {
        for (let p = el.parentElement; p; p = p.parentElement) containsBlock.add(p);
      });
      collectLoose(root, target, out, containsBlock);
    }

    out.sort((a, b) => (a.priority - b.priority) || (a.top - b.top));
    return out;
  }

  function collectLoose(root, target, out, containsBlock) {
    const cands = root.querySelectorAll("div, section, article, td, li, dd, figcaption, span");
    const seen = new Set(out.map((it) => it.el));
    for (const el of cands) {
      if (seen.has(el)) continue;
      // 先做便宜的文本长度预筛，避免为页面上每个短 span 付 innerText/布局的代价
      if (el.textContent.length < 60) continue;
      if (el.closest(SELECTOR)) continue;          // 已经被常规通道覆盖（自己或祖先）
      if (containsBlock.has(el)) continue;         // 内部还有真正的块级元素
      if (el.closest(SKIP) || el.closest(".butea-host")) continue;
      if (el.querySelector(".butea-host")) continue;
      if (el.closest("[data-butea-src]")) continue;

      const full = (el.innerText || "").replace(/\s+/g, " ").trim();
      if (full.length < 60) continue;

      // 只看"叶子文本块"：内部没有哪个子元素独占大部分文字（那就是包裹层）
      let maxChild = 0;
      for (const child of el.children) {
        const t = (child.innerText || "").trim().length;
        if (t > maxChild) maxChild = t;
      }
      if (maxChild >= full.length * 0.6) continue;

      const own = ownText(el);
      const directOk = own.length >= 40 && own.length / full.length >= 0.55;
      // React 站点（X 等）常见 <div><span>正文</span></div>：行内元素自己就是正文
      const display = getComputedStyle(el).display;
      const inlineLeaf = /^inline/.test(display) && own.length === 0;
      if (!directOk && !inlineLeaf) continue;

      if (!usable(el, full, target, null, false)) continue;
      if (!/^(block|flex|grid|list-item|table-cell|flow-root|inline|inline-block|contents)$/.test(display)) continue;
      if (!clearStale(el, full)) continue;
      if (!isVisible(el)) continue;

      pushItem(out, el, full);
    }
  }

  function findXHost(el) {
    const next = el.nextElementSibling;
    if (next && next.classList.contains("butea-host")) return next;
    const anchor = el.closest("a");
    const afterAnchor = anchor && anchor.nextElementSibling;
    if (afterAnchor && afterAnchor.classList.contains("butea-host")) return afterAnchor;
    return null;
  }

  // X 时间线是虚拟列表：只翻推文正文和个人简介，不碰按钮/导航；文本变化时重翻
  function collectX(target) {
    const out = [];
    const vh = window.innerHeight;
    const X_SELECTOR = '[data-testid="tweetText"], [data-testid="UserDescription"]';

    document.querySelectorAll(X_SELECTOR).forEach((el) => {
      if (el.closest("[data-butea-ui]")) return;

      const text = (el.innerText || "").replace(/\s+/g, " ").trim();
      if (text.length < 2) return;
      if (!/\p{L}/u.test(text)) return;
      if (isTargetText(text, target)) return;

      const hash = textHash(text);
      if (el.hasAttribute("data-butea-src")) {
        const host = findXHost(el);
        if (host && el.getAttribute("data-butea-hash") === hash) return;
        // 文本变化，或 React 重渲染把译文节点删了：先清理再重翻
        if (host) host.remove();
        if (el.__buteaCleanup) { el.__buteaCleanup(); el.__buteaCleanup = null; }
        el.removeAttribute("data-butea-src");
        el.removeAttribute("data-butea-hash");
      }

      if (!isVisible(el)) return;
      pushItem(out, el, text, { x: true });
    });

    out.sort((a, b) => (a.priority - b.priority) || (a.top - b.top));
    return out;
  }

  /* ---------------- rendering ---------------- */
  const SHADOW_CSS = `
    :host { all: initial; display: block; }
    .box {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", sans-serif;
      font-size: 14px; line-height: 1.72; color: #6b7280;
      border-left: 2px solid #ffb86b; padding: 2px 0 2px 10px; margin: 6px 0 2px;
      white-space: pre-wrap; word-break: break-word;
    }
    .box.chunk { margin-top: 0; padding-top: 0; }
    .box.pending .txt::after {
      content: ""; display: inline-block; width: 140px; height: 11px; border-radius: 3px;
      background: linear-gradient(90deg, #e5e7eb 25%, #f3f4f6 50%, #e5e7eb 75%);
      background-size: 200% 100%; animation: bsh 1.2s infinite;
    }
    @keyframes bsh { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
    :host([data-theme="dark"]) .box { color: #b9b9c2; border-left-color: #f59e0b; }
    :host([data-theme="dark"]) .box.pending .txt::after {
      background: linear-gradient(90deg, #27272a 25%, #3f3f46 50%, #27272a 75%);
      background-size: 200% 100%;
    }
    @media (prefers-color-scheme: dark) {
      .box { color: #a1a1aa; border-left-color: #f59e0b; }
      .box.pending .txt::after {
        background: linear-gradient(90deg, #27272a 25%, #3f3f46 50%, #27272a 75%);
        background-size: 200% 100%;
      }
    }
    :host([data-platform="x"]) .box {
      font-family: inherit;
      font-size: 14px;
      line-height: 1.6;
      color: inherit;
      opacity: .85;
      padding: 1px 0 1px 8px;
      margin: 5px 0 2px;
      border-left-color: rgba(255, 184, 107, .85);
    }
    :host([data-platform="x"]) .box.pending .txt::after {
      width: 100px; height: 10px;
    }
  `;

  function setSourceHidden(item, hidden) {
    if (hidden && item.skipped) return;
    const el = item.el;
    // LI / TD / TH 的译文挂在元素内部，不能整个隐藏；只隐藏包住原文的那一层
    if (ONLY_SKIP_TAGS.has(el.tagName)) {
      const wrap = el.querySelector(":scope > [data-butea-wrap]");
      if (wrap) wrap.style.display = hidden ? "none" : "contents";
      return;
    }
    if (hidden) {
      if (!el.hasAttribute("data-butea-display")) {
        el.setAttribute("data-butea-display", el.style.display || "");
      }
      el.style.display = "none";
    } else if (el.hasAttribute("data-butea-display")) {
      const d = el.getAttribute("data-butea-display");
      if (d) el.style.display = d;
      else el.style.removeProperty("display");
      el.removeAttribute("data-butea-display");
    }
  }

  // 把元素原有子节点包进一层 display:contents 的 span，便于"仅译文"时单独隐藏原文
  function wrapChildren(el) {
    if (el.querySelector(":scope > [data-butea-wrap]")) return;
    const wrap = document.createElement("span");
    wrap.setAttribute("data-butea-wrap", "1");
    wrap.style.display = "contents";
    while (el.firstChild) wrap.appendChild(el.firstChild);
    el.appendChild(wrap);
  }

  function applyMode() {
    document.querySelectorAll(".butea-host").forEach((host) => {
      host.style.display = state.mode === "hover" ? "none" : "block";
    });
    state.items.forEach((item) => {
      setSourceHidden(item, state.mode === "translation");
    });
  }

  // 页面是深色还是浅色：看 body/html 的背景亮度，取不到就退回系统主题
  function pageTheme() {
    const pick = (el) => {
      if (!el) return "";
      const bg = getComputedStyle(el).backgroundColor || "";
      return /rgba?\(/.test(bg) && !/rgba\(0, 0, 0, 0\)/.test(bg) ? bg : "";
    };
    const bg = pick(document.body) || pick(document.documentElement);
    const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (m) {
      const lum = 0.299 * +m[1] + 0.587 * +m[2] + 0.114 * +m[3];
      return lum < 128 ? "dark" : "light";
    }
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  // 有些页面（如 Google 搜索结果）把容器翻转、再把每个子元素翻回来以调换顺序；
  // 我们插入的译文没有被翻回来，会倒着显示，这里按祖先的累计翻转补偿。
  const flipCache = new WeakMap();
  function flipOf(el) {
    if (!el || el === document.documentElement) return [1, 1];
    let f = flipCache.get(el);
    if (f) return f;
    f = flipOf(el.parentElement).slice();
    try {
      const m = /^matrix(3d)?\(([^)]+)\)/.exec(getComputedStyle(el).transform);
      if (m) {
        const v = m[2].split(",").map(Number);
        if (v[0] < 0) f[0] = -f[0];
        if (v[m[1] ? 5 : 3] < 0) f[1] = -f[1];
      }
    } catch (_) {}
    flipCache.set(el, f);
    return f;
  }
  function unflip(host) {
    const [sx, sy] = flipOf(host.parentElement);
    if (sx > 0 && sy > 0) return;
    host.style.transform = `scale(${sx}, ${sy})`;
    // 上下翻转的容器里视觉顺序也是反的：挪到原文前面，译文才会显示在原文下方
    const prev = host.previousElementSibling;
    if (sy < 0 && prev) prev.insertAdjacentElement("beforebegin", host);
  }

  function createHost(item, index) {
    const host = document.createElement("div");
    host.className = "butea-host";
    host.setAttribute("data-butea", "1");
    host.setAttribute("data-platform", item.x ? "x" : "web");
    host.setAttribute("data-theme", pageTheme());
    if (item.x) {
      // X 的主题色不一定挂在父容器上；直接取推文正文的计算色，避免暗色主题下黑字不可见
      try {
        const cs = getComputedStyle(item.el);
        host.style.color = cs.color;
        host.style.fontFamily = cs.fontFamily;
      } catch (_) {}
    }
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = SHADOW_CSS;
    shadow.appendChild(style);

    // 长段落会切成多块：先把槽位按顺序建好，谁先返回都填到自己那一格，
    // 这样模型乱序返回也不会把句子拼乱。
    const total = Math.max(1, item.chunkTotal || 1);
    const slots = [];
    for (let k = 0; k < total; k++) {
      const box = document.createElement("div");
      box.className = "box pending" + (k > 0 ? " chunk" : "");
      const txt = document.createElement("span");
      txt.className = "txt";
      txt.dir = "auto";
      box.appendChild(txt);
      shadow.appendChild(box);
      slots.push({ box, txt });
    }
    const box = slots[0].box;
    const txt = slots[0].txt;

    if (item.x) {
      const anchor = item.el.closest("a");
      if (anchor) anchor.insertAdjacentElement("afterend", host);
      else item.el.insertAdjacentElement("afterend", host);
    } else if (["LI", "TD", "TH"].includes(item.el.tagName)) {
      wrapChildren(item.el);
      item.el.appendChild(host);
    } else item.el.insertAdjacentElement("afterend", host);
    unflip(host);

    item.el.__buteaHost = host;
    item.el.__buteaSlots = slots;
    item.el.setAttribute("data-butea-src", "1");
    item.el.setAttribute("data-butea-hash", textHash(item.text));
    item.host = host;
    item.box = box;
    item.txt = txt;
    if (item.x) host.__buteaSrc = item.el;

    let hideTimer = null;
    const show = () => {
      if (state.mode !== "hover") return;
      clearTimeout(hideTimer);
      host.style.display = "block";
    };
    const hide = () => {
      if (state.mode !== "hover") return;
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => { host.style.display = "none"; }, 120);
    };
    item.el.addEventListener("mouseenter", show);
    item.el.addEventListener("mouseleave", hide);
    item.el.__buteaCleanup = () => {
      clearTimeout(hideTimer);
      item.el.removeEventListener("mouseenter", show);
      item.el.removeEventListener("mouseleave", hide);
    };
    host.addEventListener("mouseenter", show);
    host.addEventListener("mouseleave", hide);
    if (state.mode === "hover") host.style.display = "none";

    state.items.set(index, item);
    setSourceHidden(item, state.mode === "translation");
    return item;
  }

  // 长段落的第 2 块起：复用第一个 host，认领建好时预留的槽位
  function addChunk(item, index, host) {
    const slots = item.el.__buteaSlots || [];
    const slot = slots[item.chunkIndex];
    if (!slot) {                       // 兜底：槽位数对不上时（例如文本变长）再补一格
      const shadow = host.shadowRoot;
      const box = document.createElement("div");
      box.className = "box pending chunk";
      const txt = document.createElement("span");
      txt.className = "txt";
      txt.dir = "auto";
      box.appendChild(txt);
      shadow.appendChild(box);
      slots[item.chunkIndex] = { box, txt };
      item.el.__buteaSlots = slots;
      item.host = host; item.box = box; item.txt = txt;
    } else {
      item.host = host; item.box = slot.box; item.txt = slot.txt;
    }
    state.items.set(index, item);
    setSourceHidden(item, state.mode === "translation");
    return item;
  }

  function refreshXColors() {
    document.querySelectorAll('.butea-host[data-platform="x"]').forEach((host) => {
      const src = host.__buteaSrc;
      if (!src || !src.isConnected) return;
      try {
        const cs = getComputedStyle(src);
        host.style.color = cs.color;
        host.style.fontFamily = cs.fontFamily;
      } catch (_) {}
    });
  }

  function setMode(mode) {
    state.mode = normalizeMode(mode);
    applyMode();
    if (state.settings) chrome.storage.local.set({ butea_settings: Object.assign({}, state.settings, { mode: state.mode }) });
    updateHud();
  }

  /* ---------------- HUD ---------------- */
  function ensureHud() {
    if (state.hud) return state.hud;
    const hud = document.createElement("div");
    hud.id = "butea-hud";
    hud.style.cssText = [
      "position:fixed", "right:16px", "bottom:16px", "z-index:2147483647",
      "max-width:320px", "padding:8px 12px", "border-radius:10px",
      "font:12px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC',sans-serif",
      "color:#fff", "background:#111827", "box-shadow:0 8px 28px rgba(0,0,0,.28)",
      "cursor:pointer", "user-select:none", "opacity:.94",
    ].join(";");
    hud.title = tl("点击还原原文");
    hud.addEventListener("click", () => restore());
    document.documentElement.appendChild(hud);
    state.hud = hud;
    return hud;
  }

  let hudHideTimer = null;

  function showHud(text, kind) {
    const hud = ensureHud();
    clearTimeout(hudHideTimer);
    hud.style.opacity = ".94";
    hud.textContent = text;
    hud.style.background = kind === "error" ? "#7f1d1d" : kind === "warn" ? "#78350f" : "#111827";
  }

  // 翻译完成后让 HUD 自己退场，页面上不留常驻方块
  function hideHudLater(ms) {
    clearTimeout(hudHideTimer);
    hudHideTimer = setTimeout(() => {
      const hud = state.hud;
      if (!hud) return;
      hud.style.transition = "opacity .25s ease";
      hud.style.opacity = "0";
      setTimeout(() => {
        if (state.hud === hud && hud.style.opacity === "0") {
          hud.remove();
          state.hud = null;
        }
      }, 300);
    }, ms);
  }

  function updateHud(done) {
    if (!state.active) return;
    const total = state.items.size;
    if (done) {
      const hit = total ? Math.round((state.cached / Math.max(1, state.cached + state.translated)) * 100) : 0;
      const tag = state.usedFallback ? tl(" · 备选") : "";
      showHud("Transleaf" + (state.cost ? " · ¥" + state.cost.toFixed(4) : "") + tl(" · 缓存 ") + hit + "%" + tag);
      hideHudLater(2600);
    } else {
      // 进度比tl("翻译中…")更有用：长页面能看出卡住还是在走。最多 8 次/秒。
      const now = Date.now();
      if (now - state.hudAt < 120) return;
      state.hudAt = now;
      const progress = state.seen.size ? " " + state.seen.size + "/" + total : "";
      const cached = state.cachedLive ? tl(" · 缓存 ") + state.cachedLive : "";
      const tag = state.usedFallback ? tl("（备选）") : "";
      showHud("Transleaf · " + tl("翻译中") + progress + cached + tag);
    }
  }

  // 主模型失败切备选时的短暂提示（不打断阅读，4 秒后自动让位给 HUD 状态）
  function showErrorBanner(message) {
    if (state.errorBanner) {
      state.errorBanner.remove();
      state.errorBanner = null;
    }
    const banner = document.createElement("div");
    banner.id = "butea-error";
    banner.style.cssText = [
      "position:fixed", "top:16px", "left:50%", "transform:translateX(-50%)",
      "z-index:2147483647", "max-width:min(760px,92vw)",
      "padding:12px 44px 12px 14px", "border-radius:10px",
      "background:#7f1d1d", "color:#fff",
      "font:13px/1.6 -apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC',sans-serif",
      "box-shadow:0 16px 44px rgba(0,0,0,.35)", "white-space:pre-wrap",
    ].join(";");
    const text = document.createElement("span");
    text.textContent = tl("Transleaf 翻译失败：") + message;
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "×";
    close.style.cssText = [
      "position:absolute", "right:6px", "top:4px", "border:0", "background:transparent",
      "color:#fff", "font-size:20px", "line-height:1", "cursor:pointer", "padding:4px 8px",
    ].join(";");
    close.addEventListener("click", () => {
      banner.remove();
      state.errorBanner = null;
    });
    const settingsBtn = document.createElement("button");
    settingsBtn.type = "button";
    settingsBtn.textContent = tl("打开设置");
    settingsBtn.style.cssText = [
      "margin-left:10px", "border:1px solid rgba(255,255,255,.45)", "background:transparent",
      "color:#fff", "border-radius:6px", "padding:2px 8px", "font-size:11px", "cursor:pointer",
    ].join(";");
    settingsBtn.addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "open-options" }).catch(() => {});
    });
    banner.appendChild(text);
    banner.appendChild(settingsBtn);
    banner.appendChild(close);
    document.documentElement.appendChild(banner);
    state.errorBanner = banner;
  }

  /* ---------------- selection translation ---------------- */
  const SEL_CSS = `
    :host { all: initial; }
    .pill, .card {
      --bg: #FAF8F5; --el: #FFFFFF; --line: #E2DDD3; --text: #202426; --muted: #6E6A63; --bad: #B42318;
      font: 13px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
    }
    .pill {
      display: inline-flex; align-items: center; gap: 5px;
      border: 1px solid rgba(32, 36, 38, .14); border-radius: 9px; background: #F3F0EA;
      padding: 4px; cursor: pointer; line-height: 1;
      box-shadow: 0 6px 18px rgba(32, 36, 38, .26);
    }
    .pill .logo { width: 18px; height: 18px; display: block; }
    .card {
      width: 360px; max-width: calc(100vw - 24px); max-height: 340px;
      background: var(--bg); color: var(--text); border: 1px solid var(--line); border-radius: 12px;
      box-shadow: 0 14px 36px rgba(32, 36, 38, .2); overflow: hidden;
      display: flex; flex-direction: column; position: relative;
    }
    .copy {
      position: absolute; top: 8px; right: 8px; width: 26px; height: 26px; padding: 0;
      display: grid; place-items: center; border: 0; border-radius: 7px;
      background: transparent; color: var(--muted); cursor: pointer;
    }
    .copy:hover { background: var(--el); color: var(--text); }
    .copy svg { width: 15px; height: 15px; display: block; }
    .body {
      padding: 12px 40px 12px 14px; font-size: 14px; line-height: 1.7; white-space: pre-wrap;
      overflow: auto; max-height: 240px; min-height: 42px;
    }
    .body.pending::after {
      content: ""; display: block; width: 70%; height: 12px; border-radius: 4px;
      background: linear-gradient(90deg, #E9E3D9 25%, #F3F0EA 50%, #E9E3D9 75%);
      background-size: 200% 100%; animation: bsel 1.2s infinite;
    }
    .body.error { color: var(--bad); }
    @keyframes bsel { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
    .foot {
      display: flex; align-items: center; gap: 8px; padding: 7px 8px 7px 14px;
      border-top: 1px solid var(--line); font-size: 11.5px; color: var(--muted);
    }
    .foot .srcmodel { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .foot .srcmodel:not(:empty)::before { content: "· "; }
    .foot button {
      border: 1px solid var(--line); background: var(--el); color: var(--text); font: inherit; font-size: 12px;
      cursor: pointer; padding: 2px 9px; border-radius: 7px; flex: none;
    }
    .foot button:hover { border-color: var(--muted); }
    .foot .lang {
      position: relative; flex: none; display: inline-flex; align-items: center; gap: 3px;
      border: 1px solid var(--line); background: var(--el); color: var(--text);
      font-size: 12px; font-weight: 600; padding: 2px 7px; border-radius: 7px;
    }
    .foot .lang:hover { border-color: var(--muted); }
    .foot .lang::after { content: "▾"; font-size: 9px; color: var(--muted); }
    .foot .lang select {
      position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer;
      font: inherit; font-size: 13px;
    }
    @media (prefers-color-scheme: dark) {
      .card { --bg: #272C2F; --el: #2F3539; --line: #3A4146; --text: #F3F0EA; --muted: #A5AAAE; --bad: #FF9B8F; }
      .body.pending::after {
        background: linear-gradient(90deg, #2F3539 25%, #3A4146 50%, #2F3539 75%);
        background-size: 200% 100%;
      }
    }
  `;

  const SEL_ICON = '<svg class="logo" viewBox="0 0 128 128" aria-hidden="true">' +
    '<path d="M43,15 H53 A27,27 0 0 1 80,42 V52 A27,27 0 0 1 53,79 H20 A4,4 0 0 1 16,75 V42 A27,27 0 0 1 43,15 Z" fill="#202426"/>' +
    '<path d="M73,49 H108 A4,4 0 0 1 112,53 V86 A27,27 0 0 1 85,113 H73 A27,27 0 0 1 46,86 V76 A27,27 0 0 1 73,49 Z" fill="#FF5A05" stroke="#F3F0EA" stroke-width="8"/></svg>';

  const svgIcon = (d) => '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + "</svg>";
  const COPY_ICON = svgIcon('<rect x="5.5" y="5.5" width="8" height="8" rx="1.6"/><path d="M10.5 5.5V4.100A1.6 1.6 0 0 0 8.900 2.5H4.100A1.6 1.6 0 0 0 2.5 4.100v4.800a1.6 1.6 0 0 0 1.6 1.6h1.400"/>');
  const DONE_ICON = svgIcon('<path d="M3 8.5l3.200 3.200L13 4.800"/>');
  const FAIL_ICON = svgIcon('<path d="M4 4l8 8M12 4l-8 8"/>');

  function selEl(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function clearSelectionHost() {
    if (state.selPort) {
      try { state.selPort.postMessage({ type: "cancel" }); state.selPort.disconnect(); } catch (_) {}
      state.selPort = null;
    }
    if (state.selHost) {
      state.selHost.remove();
      state.selHost = null;
    }
    state.selText = "";
    state.selRange = null;
    state.selCard = null;
  }

  // 记住"用户选的是哪一段"，滚动时按 Range 重新量一次位置，
  // 比用滚动增量去猜更准，也能跟上页面内部滚动容器。
  function rememberRange() {
    try {
      const sel = window.getSelection();
      state.selRange = sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null;
    } catch (_) {
      state.selRange = null;
    }
  }

  function rangeRect(range) {
    try {
      const r = range.getBoundingClientRect();
      if (!r || (!r.width && !r.height)) return null;
      // 词滚出视口就收起（留 8px 余量，避免贴边抖动）
      if (r.bottom < -8 || r.top > window.innerHeight + 8) return null;
      return r;
    } catch (_) {
      return null;
    }
  }

  function hideSelectionUI() {
    clearSelectionHost();
  }

  function createSelHost() {
    const host = document.createElement("div");
    host.setAttribute("data-butea-ui", "selection");
    host.style.cssText = "position:fixed;z-index:2147483646;left:0;top:0;";
    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = SEL_CSS;
    shadow.appendChild(style);
    document.documentElement.appendChild(host);
    return { host, shadow };
  }

  function placePill(host, rect) {
    const w = 28, h = 28;
    let left = rect.left + rect.width / 2 - w / 2;
    let top = rect.bottom + 8;
    if (top + h > window.innerHeight - 8) top = rect.top - h - 8;
    host.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, left)) + "px";
    host.style.top = Math.max(8, top) + "px";
  }

  function placeCard(host, rect) {
    const w = 360;
    let left = rect.left + rect.width / 2 - w / 2;
    left = Math.max(10, Math.min(window.innerWidth - w - 10, left));
    let top = rect.bottom + 10;
    if (top + 220 > window.innerHeight - 10) top = rect.top - 230;
    host.style.left = left + "px";
    host.style.top = Math.max(10, top) + "px";
    requestAnimationFrame(() => {
      const h = host.getBoundingClientRect().height;
      if (rect.bottom + 10 + h > window.innerHeight - 8) {
        host.style.top = Math.max(8, rect.top - h - 10) + "px";
      }
    });
  }

  function showSelectionPill(text, rect) {
    clearSelectionHost();
    state.selText = text;
    rememberRange();
    const { host, shadow } = createSelHost();
    const pill = selEl("button", "pill");
    pill.type = "button";
    pill.innerHTML = SEL_ICON;
    pill.title = tl("翻译");
    pill.setAttribute("aria-label", tl("翻译"));
    pill.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      // 滚动过之后 rect 已经过时，按当前 Range 重新量一次
      const live = state.selRange ? rangeRect(state.selRange) : null;
      openSelectionCard(text, live || rect);
    });
    shadow.appendChild(pill);
    placePill(host, rect);
    state.selHost = host;
  }

  async function copyToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    if (!ok) throw new Error("copy failed");
  }

  function openSelectionCard(text, rect) {
    clearSelectionHost();
    state.selText = text;
    rememberRange();
    const { host, shadow } = createSelHost();
    const card = selEl("div", "card");
    const langSel = selEl("select");
    langSel.title = tl("译成");
    langSel.setAttribute("aria-label", tl("译成"));
    tlLangs.forEach((l) => langSel.add(new Option(l, l)));
    langSel.value = (state.settings && state.settings.targetLang) || tlDefaultTarget();
    const langBox = selEl("span", "lang");
    const langCode = selEl("span", "", tlLangCode(langSel.value));
    langBox.appendChild(langCode);
    langBox.appendChild(langSel);
    const copyBtn = selEl("button", "copy");
    const setCopy = (icon, tip) => {
      copyBtn.innerHTML = icon;
      copyBtn.title = tip;
      copyBtn.setAttribute("aria-label", tip);
    };
    setCopy(COPY_ICON, tl("复制"));
    const closeBtn = selEl("button", "x", "✕");
    copyBtn.type = closeBtn.type = "button";
    closeBtn.title = tl("关闭");

    const body = selEl("div", "body pending");
    body.dir = "auto";
    const foot = selEl("div", "foot");
    const footStatus = selEl("span", "", tl("翻译中…"));
    const footModel = selEl("span", "srcmodel", "");
    foot.appendChild(footStatus);
    foot.appendChild(footModel);
    foot.appendChild(langBox);
    foot.appendChild(closeBtn);
    card.appendChild(body);
    card.appendChild(copyBtn);
    card.appendChild(foot);
    shadow.appendChild(card);
    placeCard(host, rect);
    state.selHost = host;
    state.selCard = card;

    let acc = "";
    closeBtn.addEventListener("click", hideSelectionUI);
    copyBtn.addEventListener("click", async () => {
      if (!acc) return;
      try {
        await copyToClipboard(acc);
        setCopy(DONE_ICON, tl("已复制"));
      } catch (_) {
        setCopy(FAIL_ICON, tl("复制失败"));
      }
      setTimeout(() => setCopy(COPY_ICON, tl("复制")), 1200);
    });

    // 卡片里换目标语言只影响这一张卡片，不改设置里的"译成"
    const run = () => {
      if (state.selPort) {
        try { state.selPort.postMessage({ type: "cancel" }); state.selPort.disconnect(); } catch (_) {}
        state.selPort = null;
      }
      acc = "";
      body.textContent = "";
      body.className = "body pending";
      footStatus.textContent = tl("翻译中…");
      footModel.textContent = "";
      let port;
      try {
        port = chrome.runtime.connect({ name: "butea-selection" });
      } catch (_) {
        body.classList.remove("pending");
        body.classList.add("error");
        body.textContent = tl("扩展刚更新，请刷新页面后再试");
        if (foot.firstChild) foot.firstChild.textContent = tl("需要刷新");
        return;
      }
      state.selPort = port;
      port.onMessage.addListener((msg) => {
        if (state.selPort !== port) return;
        if (msg.type === "delta") {
          acc += msg.text;
          body.textContent = acc;
          body.classList.remove("pending");
        } else if (msg.type === "reset") {
          acc = "";
          body.textContent = "";
          body.classList.add("pending");
        } else if (msg.type === "notice") {
          if (footModel) footModel.title = msg.text || "";
        } else if (msg.type === "done") {
          const status = footStatus;
          if (status) {
            const secs = msg.ms ? (msg.ms / 1000).toFixed(2) + "s" : "";
            status.textContent = msg.cached
              ? tl("已翻译过 · 免费")
              : [msg.cost ? "¥" + Number(msg.cost).toFixed(4) : "", secs].filter(Boolean).join(" · ");
          }
          // 把"这次是谁翻的"直接写在卡片上，省得猜
          if (footModel) {
            const label = msg.label || msg.model || "";
            const tag = msg.used === "fallback" ? tl("备选") : "";
            footModel.textContent = [label, tag].filter(Boolean).join(" · ");
            footModel.title = "provider: " + (msg.provider || "") + " · model: " + (msg.model || "");
          }
        } else if (msg.type === "error") {
          body.classList.remove("pending");
          body.classList.add("error");
          body.textContent = msg.message;
          if (footStatus) footStatus.textContent = tl("失败");
        }
      });
      port.onDisconnect.addListener(() => {
        if (state.selPort === port) state.selPort = null;
      });
      port.postMessage({
        type: "start",
        text,
        targetLang: langSel.value,
      });
    };
    langSel.addEventListener("change", () => {
      langCode.textContent = tlLangCode(langSel.value);
      run();
    });
    run();
  }

  function handleSelection() {
    if (!state.selectionEnabled) {
      hideSelectionUI();
      return;
    }
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    const text = sel.toString().trim();
    if (!text || text.length > 3000) {
      hideSelectionUI();
      return;
    }
    const node = sel.anchorNode;
    const el = node && (node.nodeType === 1 ? node : node.parentElement);
    // 只排除输入框和我们自己的 UI；contenteditable（SilverBullet/Notion 这类）允许划词，
    // 因为我们只往 documentElement 挂浮层，不碰编辑器内部的 DOM。
    if (el && el.closest('input,textarea,select,[data-butea-ui],.butea-host')) {
      hideSelectionUI();
      return;
    }
    let rect = null;
    try { rect = sel.getRangeAt(0).getBoundingClientRect(); } catch (_) {}
    if (!rect || (!rect.width && !rect.height)) return;
    if (state.selHost && state.selText === text) return;
    showSelectionPill(text, rect);
  }

  document.addEventListener("mouseup", (e) => {
    if (e.button !== 0) return;
    if (e.composedPath && e.composedPath().some((n) => n && n.getAttribute && n.getAttribute("data-butea-ui"))) return;
    setTimeout(handleSelection, 20);
  });

  document.addEventListener("keyup", (e) => {
    if (e.key === "Shift" || e.shiftKey) setTimeout(handleSelection, 20);
  });

  document.addEventListener("mousedown", (e) => {
    if (!state.selHost) return;
    if (e.composedPath && e.composedPath().includes(state.selHost)) return;
    hideSelectionUI();
  }, true);

  // 滚动时让划词 UI 贴着词走；词滚出视口才收起
  let followTick = 0;
  function followScroll() {
    if (!state.selHost || !state.selRange || followTick) return;
    followTick = requestAnimationFrame(() => {
      followTick = 0;
      if (!state.selHost || !state.selRange) return;
      const rect = rangeRect(state.selRange);
      if (!rect) { hideSelectionUI(); return; }
      if (state.selCard) placeCard(state.selHost, rect);
      else placePill(state.selHost, rect);
    });
  }
  document.addEventListener("scroll", followScroll, { capture: true, passive: true });
  window.addEventListener("resize", followScroll, { passive: true });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") hideSelectionUI();
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "e") {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) return;
      const text = sel.toString().trim();
      if (!text) return;
      e.preventDefault();
      let rect = null;
      try { rect = sel.getRangeAt(0).getBoundingClientRect(); } catch (_) {}
      if (rect) openSelectionCard(text, rect);
    }
  });

  /* ---------------- translation session ---------------- */
  async function startSession(batch) {
    if (!batch.length) return;
    const gen = state.generation;
    const offset = state.items.size;
    const local = new Map();

    batch.forEach((item, i) => {
      const idx = offset + i;
      const prevHost = item.chunkIndex > 0 ? item.el.__buteaHost : null;
      if (prevHost && prevHost.isConnected) addChunk(item, idx, prevHost);
      else createHost(item, idx);
      local.set(i, item);
    });
    updateHud();

    const port = chrome.runtime.connect({ name: "butea-translate" });
    state.ports.add(port);

    port.onMessage.addListener((msg) => {
      if (gen !== state.generation) return;
      if (msg.type === "seg") {
        const item = local.get(msg.index);
        if (!item) return;
        item.txt.textContent = msg.text;
        item.box.classList.remove("pending");
        const gIdx = offset + msg.index;
        if (!state.seen.has(gIdx)) {
          state.seen.add(gIdx);
          if (msg.cached) state.cachedLive++;
          updateHud();
        }
      } else if (msg.type === "skip") {
        // 这一段不用翻（已经是目标语言，或引擎翻不了）：撤掉占位，原文照常显示
        const item = local.get(msg.index);
        if (!item) return;
        item.skipped = true;
        setSourceHidden(item, false);
        item.box.remove();
        if (item.host && item.host.shadowRoot && !item.host.shadowRoot.querySelector(".box")) item.host.remove();
        const gIdx = offset + msg.index;
        if (!state.seen.has(gIdx)) {
          state.seen.add(gIdx);
          updateHud();
        }
      } else if (msg.type === "done") {
        state.translated += msg.stats.translated || 0;
        state.cached += msg.stats.cached || 0;
        state.cost += msg.stats.cost || 0;
        state.usedFallback = msg.used === "fallback" || state.usedFallback;
        updateHud(true);
      } else if (msg.type === "notice") {
        state.usedFallback = true;
        updateHud(false);
      } else if (msg.type === "error") {
        local.forEach((it) => {
          if (it.box && it.box.classList.contains("pending")) {
            it.box.classList.remove("pending");
            it.txt.textContent = tl("（翻译失败，详见页面顶部提示）");
          }
        });
        showHud("Transleaf · " + msg.message, "error");
        showErrorBanner(msg.message);
        console.error("[Butea] 翻译失败：", msg.message);
      }
    });

    port.onDisconnect.addListener(() => {
      state.ports.delete(port);
    });

    port.postMessage({
      type: "start",
      texts: batch.map((it) => it.text),
      targetLang: (state.settings && state.settings.targetLang) || tlDefaultTarget(),
      url: location.href,
      title: document.title,
    });
  }

  /* ---------------- toggle / restore ---------------- */
  async function getSettings() {
    const data = await chrome.storage.local.get("butea_settings");
    return data.butea_settings || {};
  }

  function hasAnyProvider(s) {
    if (!s) return false;
    if (s.apiKey || tlKeyless(s.provider)) return true;
    if (!s.fallbackEnabled) return false;
    const fp = s.fallbackProvider || "qwen-mt-cn";
    if (fp === "chrome-builtin") return true;
    const qwen = fp.startsWith("qwen-mt");
    const fbModel = s.fallbackModel || (qwen ? "qwen-mt-flash" : "");
    const fbUrl = s.fallbackBaseUrl || (qwen ? "https://maas.qianwenaiapi.com/compatible-mode/v1" : "");
    return !!fbModel && (fp === "deepl" || !!fbUrl) && !!(s.fallbackApiKey || tlKeyless(fp));
  }

  async function toggle() {
    if (state.active) return restore();
    if (state.errorBanner) {
      state.errorBanner.remove();
      state.errorBanner = null;
    }

    const settings = await getSettings();
    if (!hasAnyProvider(settings)) {
      showHud("Transleaf · " + tl("先在设置里填 API Key"), "warn");
      chrome.runtime.sendMessage({ type: "open-options" }).catch(() => {});
      return;
    }
    state.settings = settings;
    state.mode = normalizeMode(settings.mode || "bilingual");
    state.active = true;
    state.translated = 0;
    state.cached = 0;
    state.cost = 0;
    state.usedFallback = false;
    state.cachedLive = 0;
    state.seen.clear();
    state.hudAt = 0;
    state.items.clear();

    const items = collect();
    if (!items.length) {
      if (isEditorPage()) {
        showHud("Transleaf · " + tl("这是编辑器渲染的页面，整页对照暂不支持；选中文字可以直接划词翻译"), "warn");
        hideHudLater(6000);
      } else {
        showHud("Transleaf · " + tl("没有找到可翻译的段落"), "warn");
      }
      state.active = false;
      return;
    }
    await startSession(items);
    observe();
  }

  function restore() {
    clearTimeout(hudHideTimer);
    state.generation++;
    state.active = false;
    state.items.forEach((item) => setSourceHidden(item, false));
    document.querySelectorAll("[data-butea-display]").forEach((el) => {
      const d = el.getAttribute("data-butea-display");
      if (d) el.style.display = d;
      else el.style.removeProperty("display");
      el.removeAttribute("data-butea-display");
    });
    state.ports.forEach((port) => {
      try { port.postMessage({ type: "cancel" }); port.disconnect(); } catch (_) {}
    });
    state.ports.clear();
    document.querySelectorAll(".butea-host").forEach((h) => h.remove());
    document.querySelectorAll("[data-butea-src]").forEach((el) => {
      if (el.__buteaCleanup) { el.__buteaCleanup(); el.__buteaCleanup = null; }
      el.removeAttribute("data-butea-src");
      el.removeAttribute("data-butea-hash");
      el.__buteaHost = null;
      el.__buteaSlots = null;
    });
    document.querySelectorAll("[data-butea-wrap]").forEach((wrap) => {
      const parent = wrap.parentElement;
      if (!parent) return;
      while (wrap.firstChild) parent.insertBefore(wrap.firstChild, wrap);
      wrap.remove();
    });
    if (state.hud) { state.hud.remove(); state.hud = null; }
    if (state.errorBanner) { state.errorBanner.remove(); state.errorBanner = null; }
    if (state.observer) { state.observer.disconnect(); state.observer = null; }
    state.items.clear();
    state.translated = 0;
    state.cached = 0;
    state.cost = 0;
    state.cachedLive = 0;
    state.seen.clear();
    state.hudAt = 0;
  }

  /* ---------------- dynamic content ---------------- */
  function observe() {
    if (state.observer) state.observer.disconnect();
    state.observer = new MutationObserver(() => {
      if (!state.active || state.extraBusy) return;
      clearTimeout(state.extraTimer);
      state.extraTimer = setTimeout(translateNew, isXPlatform() ? 500 : 900);
    });
    state.observer.observe(document.body, { childList: true, subtree: true });
  }

  async function translateNew() {
    if (!state.active || state.extraBusy) return;
    const items = collect().filter((it) => !it.el.hasAttribute("data-butea-src"));
    if (!items.length) return;
    state.extraBusy = true;
    try {
      await startSession(items);
    } finally {
      state.extraBusy = false;
    }
  }

  /* ---------------- messages ---------------- */
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === "toggle") {
      toggle().then(() => sendResponse(getStatus())).catch(() => sendResponse(getStatus()));
      return true;
    }
    if (msg.type === "restore") {
      restore();
      sendResponse({ ok: true });
      return false;
    }
    if (msg.type === "status") {
      sendResponse(getStatus());
      return false;
    }
    if (msg.type === "sample") {
      // 弹窗用它判断这一页是什么语言，决定要不要先下载语言包
      sendResponse({ text: ((document.body && document.body.innerText) || "").replace(/\s+/g, " ").slice(0, 2000), lang: document.documentElement.lang || "" });
      return false;
    }
    if (msg.type === "setMode") {
      setMode(msg.mode);
      sendResponse(getStatus());
      return false;
    }
    return false;
  });

  function getStatus() {
    return {
      supported: true,
      active: state.active,
      mode: state.mode,
      translated: state.translated,
      progress: state.seen.size,
      count: state.items.size,
      cost: state.cost,
      cached: state.cached,
    };
  }

  // 页面加载后如果用户开了自动翻译
  function siteAutoEnabled(s) {
    const host = location.hostname;
    if (s.siteAuto && Object.prototype.hasOwnProperty.call(s.siteAuto, host)) {
      return !!s.siteAuto[host];
    }
    return !!s.autoTranslate;
  }

  getSettings().then((s) => {
    state.settings = s;
    state.selectionEnabled = s.selectionEnabled !== false;
    if (siteAutoEnabled(s) && hasAnyProvider(s)) {
      setTimeout(() => { if (!state.active) toggle(); }, 1200);
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.butea_settings) return;
    const s = changes.butea_settings.newValue || {};
    state.settings = s;
    state.selectionEnabled = s.selectionEnabled !== false;
    if (!state.selectionEnabled) hideSelectionUI();
  });

  if (isXPlatform()) {
    const refreshSoon = () => setTimeout(refreshXColors, 60);
    const themeObserver = new MutationObserver(refreshSoon);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
    if (document.body) themeObserver.observe(document.body, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
    const mq = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)");
    if (mq && mq.addEventListener) mq.addEventListener("change", refreshSoon);
  }
})();
