// 模拟 chrome.* 扩展 API，让真实 content.js 能在普通页面里跑起来
(() => {
  const settings = {
    provider: 'stub', apiKey: 'k', model: 'stub-1', baseUrl: '',
    targetLang: '简体中文', mode: 'bilingual', autoTranslate: false,
    selectionEnabled: true, siteAuto: {},
  };
  let onMessage = null;

  function makePort() {
    const port = {
      _cb: null,
      onMessage: { addListener(fn) { port._cb = fn; } },
      onDisconnect: { addListener() {} },
      disconnect() {},
      postMessage(m) {
        if (m.type === 'cancel') return;
        if (m.type !== 'start') return;
        // 划词：单条 text；整页：texts 数组
        if (m.text) {
          setTimeout(() => port._cb && port._cb({ type: 'delta', text: '【译】' + m.text }), 20);
          setTimeout(() => port._cb && port._cb({
            type: 'done', cost: 0.0002, cached: false,
            used: window.__qaUsed || 'primary', model: 'stub-1', label: 'Stub-MT',
            provider: 'stub', ms: 320,
          }), 40);
          return;
        }
        const texts = m.texts || [];
        const gap = window.__qaGap || 8;
        if (window.__qaFail) {
          setTimeout(() => port._cb && port._cb({ type: 'error', message: '模拟失败：模型返回 401（Key 无效）' }), 80);
          return;
        }
        // __qaReverse：模拟模型乱序返回（后发的先到），用来验证分块拼装
        const order = texts.map((_, i) => i);
        if (window.__qaReverse) order.reverse();
        order.forEach((i, k) => {
          setTimeout(() => port._cb && port._cb({
            type: 'seg', index: i, text: '【译】' + texts[i].slice(0, 60), final: true,
          }), 30 + k * gap);
        });
        if (window.__qaNotice) {
          setTimeout(() => port._cb && port._cb({ type: 'notice', text: window.__qaNotice }), 20);
        }
        setTimeout(() => port._cb && port._cb({
          type: 'done',
          used: window.__qaUsed || 'primary',
          stats: { translated: texts.length, cached: 0, cost: 0.0012, inTok: 120, outTok: 90 },
        }), 60 + texts.length * gap);
      },
    };
    return port;
  }

  window.chrome = {
    runtime: {
      id: 'qa-stub',
      connect() { return makePort(); },
      sendMessage() { return Promise.resolve({ ok: true }); },
      onMessage: { addListener(fn) { onMessage = fn; } },
      getURL(p) { return p; },
    },
    storage: {
      local: {
        get: async () => ({ butea_settings: Object.assign({}, settings) }),
        set: async () => {},
      },
      onChanged: { addListener() {} },
    },
  };

  window.__qaSend = (msg) => new Promise((resolve) => {
    if (!onMessage) return resolve(null);
    const ret = onMessage(msg, {}, resolve);
    if (ret !== true) resolve(null);
  });
})();
