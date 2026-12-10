// 备选模型：主模型失败时自动接管（直接跑真实 background.js，chrome.* 与网络打桩）
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = Number(process.env.QA_PORT || 9670);
const PROF = process.cwd() + '/prof-' + process.pid;

const p = spawn(CHROME, ['--headless=new','--no-sandbox','--disable-gpu','--no-first-run',
  '--disable-crash-reporter','--disable-breakpad',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROF}`,
  '--window-size=900,700','about:blank'],
  { stdio:['ignore','pipe','pipe'], env:{...process.env, TMPDIR: PROF + '/tmp'} });
p.stderr.on('data',()=>{});
process.on('exit', () => { try { p.kill('SIGKILL'); } catch (_) {} });
let info;
for (let i=0;i<200;i++){ try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await new Promise(r=>setTimeout(r,100)); } }
if (!info) { console.error('chrome did not start'); process.exit(1); }
const ws = new WebSocket(info.webSocketDebuggerUrl);
await new Promise((res,rej)=>{ ws.onopen=res; ws.onerror=rej; });
let id=0; const pending=new Map();
ws.onmessage = ev => { const m=JSON.parse(ev.data); if(m.id&&pending.has(m.id)){ const {resolve,reject}=pending.get(m.id); pending.delete(m.id); m.error?reject(new Error(JSON.stringify(m.error))):resolve(m.result);} };
const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{ const mid=++id; pending.set(mid,{resolve,reject}); ws.send(JSON.stringify({id:mid,method,params,sessionId})); });
const { targetId } = await send('Target.createTarget',{url:'about:blank'});
const { sessionId:S } = await send('Target.attachToTarget',{targetId,flatten:true});
await send('Page.enable',{},S); await send('Runtime.enable',{},S);
const ev = async (e) => { const r = await send('Runtime.evaluate',{expression:e,awaitPromise:true,returnByValue:true,userGesture:true},S); if(r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0,600)); return r.result.value; };
const wait = (ms)=>new Promise(r=>setTimeout(r,ms));
const loaded = new Promise(res=>{ const h=(e)=>{ const m=JSON.parse(e.data); if(m.method==='Page.loadEventFired'&&m.sessionId===S){ ws.removeEventListener('message',h); res(); } }; ws.addEventListener('message',h); });
await send('Page.navigate',{url:'http://127.0.0.1:8787/article'},S);
await loaded; await wait(200);

// chrome.* 打桩 + fetch 记录
await ev(`(() => {
  window.__settings = {};
  const mem = {};
  window.chrome = {
    storage: { local: {
      get: async (k) => (k === 'butea_settings' ? { butea_settings: window.__settings } : (k ? { [k]: mem[k] } : { ...mem })),
      set: async (o) => Object.assign(mem, o),
      remove: async (k) => { delete mem[k]; },
    }, onChanged: { addListener() {} } },
    runtime: { id: 'qa', getURL: (p) => p, onInstalled:{addListener(){}}, onStartup:{addListener(){}},
      onMessage:{addListener(){}}, onConnect:{addListener(){}}, sendMessage: async () => ({}), openOptionsPage(){} },
    commands: { onCommand: { addListener() {} } },
    tabs: { query: async () => [], sendMessage: async () => {}, create: async () => ({ id: 1 }) },
  };
  window.__fetched = [];
  const realFetch = window.fetch.bind(window);
  window.fetch = (url, opt) => { window.__fetched.push(typeof url === 'string' ? url : url.url); return realFetch(url, opt); };
})()`);

const src = ("Object.defineProperty(navigator,'language',{get:()=>'zh-CN',configurable:true});\n" + fs.readFileSync(process.cwd() + '/../extension/i18n.js', 'utf8') + '\n' + fs.readFileSync(process.cwd() + '/../extension/background.js', 'utf8'));
await ev(src + '\nwindow.__bg = { runSession, runSelection, getSettings, markLocalUp, markLocalDown };');

const results=[]; const check=(n,ok,d)=>{ results.push({n,ok}); console.log((ok?'PASS ':'FAIL ')+n+(d?'  → '+d:'')); };

const SETTINGS = {
  provider: 'local-hy', apiKey: '', model: 'hy-mt3-30b-a3b', baseUrl: 'http://127.0.0.1:1/v1',   // 死端口
  targetLang: '简体中文', mode: 'bilingual',
  fallbackEnabled: true, fallbackProvider: 'openai', fallbackApiKey: 'k',
  fallbackModel: 'mock-1', fallbackBaseUrl: 'http://127.0.0.1:8787/v1',
};

// 跑一次 session，收集 port 消息
const runSession = (texts) => ev(`(async () => {
  window.__settings = ${JSON.stringify(SETTINGS)};
  window.__fetched = [];
  const msgs = [];
  const port = { postMessage: (m) => msgs.push(m), onMessage: { addListener() {} },
                 onDisconnect: { addListener() {} }, disconnect() {} };
  let error = null;
  try {
    await window.__bg.runSession(port, { texts: ${JSON.stringify(texts)} }, { cancelled: false, signal: undefined });
  } catch (e) { error = String(e && e.message || e); }
  return JSON.stringify({ msgs, error, fetched: window.__fetched });
})()`);

const textsFor = (tag) => [
  tag + ' first: every translation is a small act of transportation.',
  tag + ' second: the meaning has to be lifted out of one language.',
  tag + ' third: if the same paragraph is translated twice it should be free.',
];
const texts = textsFor('A');

// A. 主模型挂 → 备选接管
let r = JSON.parse(await runSession(texts));
const segs = r.msgs.filter(m => m.type === 'seg' && m.final);
const notice = r.msgs.find(m => m.type === 'notice');
const done = r.msgs.find(m => m.type === 'done');
console.log('A. 消息类型:', r.msgs.map(m => m.type + (m.index !== undefined ? '@' + m.index : '')).join(','));
check('主模型失败不报错', r.error === null, r.error);
check('三段都拿到了译文', segs.length === 3 && new Set(segs.map(s => s.index)).size === 3, segs.length + ' 段');
check('发了切换提示', !!notice, notice && notice.text);
check('done 标记为 fallback', done && done.used === 'fallback', done && done.used);
check('成本按备选价格计', done && done.stats.cost > 0, done && String(done.stats.cost));
check('没有重复翻同一段', segs.length === new Set(segs.map(s => s.index)).size);

// B. 主模型正常 → 不该碰备选
const WORKING = Object.assign({}, SETTINGS, { provider: 'openai', apiKey: 'k', model: 'mock-1', baseUrl: 'http://127.0.0.1:8787/v1' });
const textsB = textsFor('B');
r = JSON.parse(await ev(`(async () => {
  window.__settings = ${JSON.stringify(WORKING)};
  window.__fetched = [];
  const msgs = [];
  const port = { postMessage: (m) => msgs.push(m), onMessage: { addListener() {} }, onDisconnect: { addListener() {} }, disconnect() {} };
  await window.__bg.runSession(port, { texts: ${JSON.stringify(textsB)} }, { cancelled: false, signal: undefined });
  return JSON.stringify({ msgs, fetched: window.__fetched });
})()`));
const done2 = r.msgs.find(m => m.type === 'done');
check('主模型正常时不切换到备选', done2 && done2.used === 'primary' && !r.msgs.some(m => m.type === 'notice'));
check('只请求了一次（无多余调用）', r.fetched.length === 1, r.fetched.length + ' 次');

// C. 两边都挂 → 抛错，走错误提示
const BOTH_DEAD = Object.assign({}, SETTINGS);
BOTH_DEAD.fallbackBaseUrl = 'http://127.0.0.1:1/v1';
const textsC = textsFor('C');
r = JSON.parse(await ev(`(async () => {
  window.__settings = ${JSON.stringify(BOTH_DEAD)};
  const msgs = [];
  const port = { postMessage: (m) => msgs.push(m), onMessage: { addListener() {} }, onDisconnect: { addListener() {} }, disconnect() {} };
  let error = null;
  try { await window.__bg.runSession(port, { texts: ${JSON.stringify(textsC)} }, { cancelled: false, signal: undefined }); }
  catch (e) { error = String(e && e.message || e); }
  return JSON.stringify({ error, notices: msgs.filter(m => m.type === 'notice').length });
})()`));
check('两边都失败时抛出错误', !!r.error, (r.error || '').slice(0, 40));

// D. 划词：主模型挂 → 备选接管，且会先 reset（先手动清掉熔断，走"真的去试主模型"这条路）
r = JSON.parse(await ev(`(async () => {
  window.__settings = ${JSON.stringify(SETTINGS)};
  window.__bg.markLocalUp();
  const msgs = [];
  const port = { postMessage: (m) => msgs.push(m), onMessage: { addListener() {} }, onDisconnect: { addListener() {} }, disconnect() {} };
  let error = null;
  try { await window.__bg.runSelection(port, { text: 'grasped ' + Date.now() }, { cancelled: () => false, signal: undefined }); }
  catch (e) { error = String(e && e.message || e); }
  return JSON.stringify({ msgs, error });
})()`));
const delta = r.msgs.filter(m => m.type === 'delta').map(m => m.text).join('');
const doneD = r.msgs.find(m => m.type === 'done');
check('划词备选接管成功', !r.error && delta.includes('【译】'), r.error || delta.slice(0, 30));
check('划词切换前清空了半截文本', r.msgs.some(m => m.type === 'reset'));

// E. 本地模型熔断：连续两次，第二次不再去撞本地（省一次等待）
r = JSON.parse(await ev(`(async () => {
  window.__settings = ${JSON.stringify(SETTINGS)};
  window.__fetched = [];
  const msgs = [];
  const port = { postMessage: (m) => msgs.push(m), onMessage: { addListener() {} }, onDisconnect: { addListener() {} }, disconnect() {} };
  for (let i = 0; i < 2; i++) {
    await window.__bg.runSession(port, { texts: ['E' + i + ' sentence for breaker test.'] }, { cancelled: false, signal: undefined });
  }
  return JSON.stringify({ fetched: window.__fetched });
})()`));
const deadHits = r.fetched.filter(u => u.includes('127.0.0.1:1')).length;
const okHits = r.fetched.filter(u => u.includes('127.0.0.1:8787')).length;
console.log('E. 两次请求:', r.fetched.length, '撞本地:', deadHits, '走备选:', okHits);
// 前面的用例已经让本地失败过一次，熔断应当已生效：之后只发备选请求
check('本地失败后熔断，不再重复撞墙', deadHits === 0 && okHits === 2, '本地 ' + deadHits + ' / 备选 ' + okHits);

// F. 划词同样受熔断保护：本地已判死，第二次直接走备选
r = JSON.parse(await ev(`(async () => {
  window.__settings = ${JSON.stringify(SETTINGS)};
  window.__fetched = [];
  const port = { postMessage: () => {}, onMessage: { addListener() {} }, onDisconnect: { addListener() {} }, disconnect() {} };
  for (let i = 0; i < 2; i++) {
    await window.__bg.runSelection(port, { text: 'breaker ' + i + ' ' + Date.now() }, { cancelled: () => false, signal: undefined });
  }
  return JSON.stringify({ fetched: window.__fetched });
})()`));
const selDead = r.fetched.filter(u => u.includes('127.0.0.1:1')).length;
console.log('F. 两次划词 撞本地:', selDead, '总数:', r.fetched.length);
check('划词也走熔断（不再每次撞本地）', selDead === 0 && r.fetched.length === 2, '本地 ' + selDead + ' / 共 ' + r.fetched.length);

console.log('\n' + results.filter(r=>r.ok).length + '/' + results.length + ' 通过');
try{ ws.close(); }catch{}
process.exit(results.every(r=>r.ok) ? 0 : 1);
