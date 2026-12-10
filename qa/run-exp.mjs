// 体验收尾：页内去重、请求超时、单段失败不中断（直接跑真实 background.js）
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = Number(process.env.QA_PORT || 9670);
const PROF = process.cwd() + '/prof-' + process.pid;

const p = spawn(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run',
  '--disable-crash-reporter', '--disable-breakpad',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROF}`,
  '--window-size=900,700', 'about:blank'],
  { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, TMPDIR: PROF + '/tmp' } });
p.stderr.on('data', () => {});
process.on('exit', () => { try { p.kill('SIGKILL'); } catch (_) {} });
let info;
for (let i = 0; i < 200; i++) { try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
if (!info) { console.error('chrome did not start'); process.exit(1); }
const ws = new WebSocket(info.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let id = 0; const pending = new Map();
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); } };
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const mid = ++id; pending.set(mid, { resolve, reject }); ws.send(JSON.stringify({ id: mid, method, params, sessionId })); });
const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId: S } = await send('Target.attachToTarget', { targetId, flatten: true });
await send('Page.enable', {}, S); await send('Runtime.enable', {}, S);
const ev = async (e) => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true, userGesture: true }, S); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 600)); return r.result.value; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const loaded = new Promise((res) => { const h = (e) => { const m = JSON.parse(e.data); if (m.method === 'Page.loadEventFired' && m.sessionId === S) { ws.removeEventListener('message', h); res(); } }; ws.addEventListener('message', h); });
await send('Page.navigate', { url: 'http://127.0.0.1:8787/article' }, S);
await loaded; await wait(200);

// chrome.* 打桩 + fetch 记录（含请求体，用来断言去重后只发一份）
await ev(`(() => {
  window.__settings = {};
  const mem = {};
  window.chrome = {
    storage: { local: {
      get: async (k) => (k === 'butea_settings' ? { butea_settings: window.__settings } : (k ? { [k]: mem[k] } : { ...mem })),
      set: async (o) => Object.assign(mem, o),
      remove: async (k) => { delete mem[k]; },
      session: { get: async () => ({}), set: async () => {} },
    }, onChanged: { addListener() {} } },
    runtime: { id: 'qa', getURL: (p) => p, onInstalled:{addListener(){}}, onStartup:{addListener(){}},
      onMessage:{addListener(){}}, onConnect:{addListener(){}}, sendMessage: async () => ({}), openOptionsPage(){} },
    commands: { onCommand: { addListener() {} } },
    tabs: { query: async () => [], sendMessage: async () => {}, create: async () => ({ id: 1 }) },
  };
  window.__fetched = [];
  window.__bodies = [];
  const realFetch = window.fetch.bind(window);
  window.fetch = (url, opt) => {
    window.__fetched.push(typeof url === 'string' ? url : url.url);
    window.__bodies.push(opt && opt.body ? String(opt.body) : '');
    return realFetch(url, opt);
  };
})()`);

// 把超时压短，测试不用真等 90 秒
const src = ("Object.defineProperty(navigator,'language',{get:()=>'zh-CN',configurable:true});\n" + fs.readFileSync(process.cwd() + '/../extension/i18n.js', 'utf8') + '\n' + fs.readFileSync(process.cwd() + '/../extension/background.js', 'utf8'))
  .replace('const REQUEST_TIMEOUT_MS = 60 * 1000;', 'const REQUEST_TIMEOUT_MS = 700;')
  .replace('const SELECTION_TIMEOUT_MS = 30 * 1000;', 'const SELECTION_TIMEOUT_MS = 700;');
await ev(src + '\nwindow.__bg = { runSession, explainError };');

const results = []; const check = (n, ok, d) => { results.push({ n, ok }); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  → ' + d : '')); };

const runSession = (settings, texts) => ev(`(async () => {
  window.__settings = ${JSON.stringify(settings)};
  window.__fetched = [];
  window.__bodies = [];
  const msgs = [];
  const port = { postMessage: (m) => msgs.push(m), onMessage: { addListener() {} },
                 onDisconnect: { addListener() {} }, disconnect() {} };
  let error = null;
  const t0 = Date.now();
  try {
    await window.__bg.runSession(port, { texts: ${JSON.stringify(texts)} }, { cancelled: false, signal: undefined });
  } catch (e) { error = String(e && e.message || e); }
  return JSON.stringify({ msgs, error, fetched: window.__fetched, bodies: window.__bodies, ms: Date.now() - t0 });
})()`);

const finals = (msgs) => msgs.filter((m) => m.type === 'seg' && m.final);

const MOCK = {
  provider: 'openai', apiKey: 'k', model: 'mock-1', baseUrl: 'http://127.0.0.1:8787/v1',
  targetLang: '简体中文', mode: 'bilingual', fallbackEnabled: false,
};

// 1) 页内重复段落只请求一次，其余复用
const dup = 'A repeatable sentence that appears three times on the page.';
const uniq = 'A unique sentence that only appears once here.';
let r = JSON.parse(await runSession(MOCK, [dup, uniq, dup, dup]));
let segs = finals(r.msgs);
let done = r.msgs.find((m) => m.type === 'done');
const body = r.bodies[0] ? JSON.parse(r.bodies[0]) : {};
const userText = ((body.messages || []).find((m) => m.role === 'user') || {}).content || '';
const sentLines = userText.split('\n').filter(Boolean);
console.log('去重: 请求', r.fetched.length, '段数', sentLines.length, 'final', segs.length, 'stats', JSON.stringify(done && done.stats));
check('重复段落只发一次请求', r.fetched.length === 1, r.fetched.length + ' 次');
check('请求里只带 2 个唯一段落', sentLines.length === 2, sentLines.length + ' 行');
check('4 个位置都拿到译文', segs.length === 4 && new Set(segs.map((s) => s.index)).size === 4, segs.map((s) => s.index).join(','));
check('复用的段落标记为缓存', segs.filter((s) => s.cached).length === 2, segs.map((s) => s.index + ':' + (s.cached ? 'cached' : 'sent')).join(' '));
check('统计：翻译 2 + 缓存 2', !!done && done.stats.translated === 2 && done.stats.cached === 2, done ? JSON.stringify(done.stats) : 'no done');

// 2) 请求超时：不无限转圈，给出可读错误
r = JSON.parse(await runSession(Object.assign({}, MOCK, { baseUrl: 'http://127.0.0.1:8787/hang/v1' }), ['A paragraph that will never get an answer.']));
console.log('超时:', r.error, r.ms + 'ms');
check('卡住的请求会超时', r.error === 'TIMEOUT', r.error);
check('超时在 5 秒内返回', r.ms < 5000, r.ms + 'ms');
const msg = await ev(`window.__bg.explainError({ message: 'TIMEOUT', timeoutMs: 700 })`);
check('超时提示可读', /请求超时/.test(msg) && /秒/.test(msg), msg);

// 3) 本地单段空译文：其余段照常完成，缺的那段交给备选
const LOCAL = {
  provider: 'local-hy', apiKey: '', model: 'hy-mt3-30b-a3b', baseUrl: 'http://127.0.0.1:8787/v1',
  targetLang: '简体中文', mode: 'bilingual',
  fallbackEnabled: true, fallbackProvider: 'openai', fallbackApiKey: 'k',
  fallbackModel: 'mock-1', fallbackBaseUrl: 'http://127.0.0.1:8787/v1',
};
const three = [
  'EMPTY_ME this one comes back blank from the local model.',
  'The second paragraph is perfectly normal and should succeed.',
  'The third paragraph is also normal and should not be retried.',
];
r = JSON.parse(await runSession(LOCAL, three));
segs = finals(r.msgs);
done = r.msgs.find((m) => m.type === 'done');
console.log('单段失败:', 'error=', r.error, 'final=', segs.length, '请求=', r.fetched.length, 'stats=', JSON.stringify(done && done.stats));
check('单段空译文不再中断整页', !r.error && segs.length === 3, 'error=' + r.error + ' final=' + segs.length);
check('只补翻失败的那一段', r.fetched.length === 4, r.fetched.length + ' 次请求（3 本地 + 1 备选）');
check('备选补上了空的那一段', segs.some((s) => s.index === 0 && /EMPTY_ME/.test(s.text)), JSON.stringify(segs.find((s) => s.index === 0)));
check('成功段不重复花钱', !!done && done.stats.translated === 3 && done.stats.cached === 0, done ? JSON.stringify(done.stats) : 'no done');

try { ws.close(); } catch {} p.kill('SIGKILL');
console.log('\n' + results.filter((x) => x.ok).length + '/' + results.length + ' 通过');
process.exit(results.every((x) => x.ok) ? 0 : 1);
