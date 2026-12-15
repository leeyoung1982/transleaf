// chrome.* stand-in for the screenshot generator, installed before any page script runs.
// It replaces the background service worker: translation requests are answered from the
// hand-written table in content.mjs instead of a model. window.__SHOT is set by make-shots.mjs.
(() => {
  const SHOT = window.__SHOT;
  Object.defineProperty(navigator, "language", { get: () => SHOT.navLang, configurable: true });

  // the settings scene shows Chrome's built-in engine with its language pack already present
  if (SHOT.packs) window.Translator = { availability: async () => SHOT.packs };

  const mem = { butea_settings: JSON.parse(JSON.stringify(SHOT.settings)) };
  Object.assign(mem, SHOT.store || {});
  const norm = (s) => String(s).replace(/\s+/g, "");
  window.__shotMisses = [];
  const lookup = (text) => {
    const hit = SHOT.dict[norm(text)];
    if (hit == null) { window.__shotMisses.push(text); return text; }
    return hit;
  };

  let onMessage = null;
  function makePort(info) {
    const port = {
      _cb: null,
      onMessage: { addListener(fn) { port._cb = fn; } },
      onDisconnect: { addListener() {} },
      disconnect() {},
      postMessage(m) {
        if (m.type !== "start") return;
        const emit = (msg, at) => setTimeout(() => port._cb && port._cb(msg), at);
        if (info && info.name === "butea-selection") {
          emit({ type: "delta", text: lookup(m.text) }, 20);
          emit({ type: "done", cost: 0.0001, cached: false, used: "primary", model: SHOT.settings.model,
            label: SHOT.modelLabel, provider: SHOT.settings.provider, ms: 410 }, 40);
          return;
        }
        const texts = m.texts || [];
        texts.forEach((t, i) => emit({ type: "seg", index: i, text: lookup(t), final: true }, 20 + i * 6));
        emit({ type: "done", used: "primary",
          stats: { translated: texts.length, cached: 0, cost: 0.0002 * texts.length, inTok: 0, outTok: 0 } },
          40 + texts.length * 6);
      },
    };
    return port;
  }

  const get = async (k) => {
    if (!k) return Object.assign({}, mem);
    if (Array.isArray(k)) { const o = {}; k.forEach((x) => { o[x] = mem[x]; }); return o; }
    return { [k]: mem[k] };
  };
  window.chrome = {
    runtime: {
      id: "transleaf-shots",
      connect: makePort,
      sendMessage: async () => ({ ok: true }),
      onMessage: { addListener(fn) { onMessage = fn; } },
      getURL: (p) => new URL(p, SHOT.extBase || location.href).href,
      getManifest: () => ({ version: SHOT.version }),
      openOptionsPage() {},
    },
    storage: {
      local: { get, set: async (o) => { Object.assign(mem, o); }, remove: async (k) => { delete mem[k]; } },
      session: { get: async () => ({}), set: async () => {} },
      onChanged: { addListener() {} },
    },
    tabs: {
      query: async () => [{ id: 1, url: SHOT.tabUrl || "" }],
      sendMessage: async () => SHOT.tabStatus || null,
      create: async () => ({}),
    },
  };

  // what the popup / keyboard shortcut would send to the content script
  window.__shotSend = (msg) => new Promise((resolve) => {
    if (!onMessage) return resolve(null);
    if (onMessage(msg, {}, resolve) !== true) resolve(null);
  });
})();
