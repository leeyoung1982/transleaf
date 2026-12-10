// 缓存淘汰：直接跑真实的 background.js（打桩 chrome.*），验证 TTL 与超额裁剪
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
const ev = async (e) => { const r = await send('Runtime.evaluate',{expression:e,awaitPromise:true,returnByValue:true,userGesture:true},S); if(r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0,500)); return r.result.value; };
const wait = (ms)=>new Promise(r=>setTimeout(r,ms));
const loaded = new Promise(res=>{ const h=(e)=>{ const m=JSON.parse(e.data); if(m.method==='Page.loadEventFired'&&m.sessionId===S){ ws.removeEventListener('message',h); res(); } }; ws.addEventListener('message',h); });
await send('Page.navigate',{url:'http://127.0.0.1:8787/article'},S);
await loaded; await wait(200);

// chrome.* 打桩
await ev(`(() => {
  const mem = {};
  window.chrome = {
    storage: { local: {
      get: async (k) => (k ? { [k]: mem[k] } : { ...mem }),
      set: async (o) => Object.assign(mem, o),
      remove: async (k) => { delete mem[k]; },
    }, onChanged: { addListener() {} } },
    runtime: {
      id: 'qa', getURL: (p) => p,
      onInstalled: { addListener() {} }, onStartup: { addListener() {} },
      onMessage: { addListener() {} }, onConnect: { addListener() {} },
      sendMessage: async () => ({}), openOptionsPage() {},
    },
    commands: { onCommand: { addListener() {} } },
    tabs: { query: async () => [], sendMessage: async () => {}, create: async () => ({ id: 1 }) },
  };
})()`);

// 把 CACHE_MAX 改成 50 再加载，方便构造超额场景（逻辑与线上一致）
const src = ("Object.defineProperty(navigator,'language',{get:()=>'zh-CN',configurable:true});\n" + fs.readFileSync(process.cwd() + '/../extension/i18n.js', 'utf8') + '\n' + fs.readFileSync(process.cwd() + '/../extension/background.js', 'utf8'))
  .replace('const CACHE_MAX = 12000;', 'const CACHE_MAX = 50;');
await ev(src + '\nwindow.__bg = { sweepCache, cacheSet, cacheGetMany, openDB, CACHE_MAX, CACHE_TTL_MS };');

const results=[]; const check=(n,ok,d)=>{ results.push({n,ok}); console.log((ok?'PASS ':'FAIL ')+n+(d?'  → '+d:'')); };

const seed = (spec) => ev(`(async () => {
  const db = await window.__bg.openDB();
  await new Promise((res) => {
    const tx = db.transaction('cache', 'readwrite');
    const st = tx.objectStore('cache');
    ${JSON.stringify(spec)}.forEach(([k, ts]) => st.put({ text: 'x', ts }, k));
    tx.oncomplete = res; tx.onerror = res;
  });
  return 'ok';
})()`);

const count = () => ev(`(async () => {
  const db = await window.__bg.openDB();
  return await new Promise((res) => {
    const req = db.transaction('cache','readonly').objectStore('cache').count();
    req.onsuccess = () => res(req.result); req.onerror = () => res(-1);
  });
})()`);

const DAY = 86400000;
const now = Date.now();

// 1) TTL：30 条过期 + 20 条新鲜
const expired = Array.from({length: 30}, (_, i) => ['old-' + i, now - 100 * DAY]);
const fresh = Array.from({length: 20}, (_, i) => ['new-' + i, now - i * 1000]);
await seed([...expired, ...fresh]);
console.log('种入:', await count());
const r1 = await ev(`window.__bg.sweepCache(true).then(s => JSON.stringify(s))`);
console.log('sweep 结果:', r1);
check('过期条目被清掉', (await count()) === 20, '剩 ' + (await count()) + ' 条');

// 2) 超额：再加 60 条，总量 80 > 50
const more = Array.from({length: 60}, (_, i) => ['add-' + i, now - (i + 1) * 60000]);
await seed(more);
const beforeOverflow = await count();
const r2 = await ev(`window.__bg.sweepCache(true).then(s => JSON.stringify(s))`);
const afterOverflow = await count();
console.log('超额前:', beforeOverflow, 'sweep:', r2, '超额后:', afterOverflow);
check('超额时裁到 80% 上限', afterOverflow === 40, beforeOverflow + ' → ' + afterOverflow);

// 3) 保留的是最新的：最新的 new-0 应该还在，最旧的 add-59 应该被删
const kept = await ev(`(async () => {
  const db = await window.__bg.openDB();
  const keys = await new Promise((res) => {
    const out = [];
    const req = db.transaction('cache','readonly').objectStore('cache').openCursor();
    req.onsuccess = () => { const c = req.result; if (!c) return res(out); out.push(c.key); c.continue(); };
  });
  return JSON.stringify({ newest: keys.includes('new-0'), oldest: keys.includes('add-59'), n: keys.length });
})()`);
console.log('保留检查:', kept);
const k = JSON.parse(kept);
check('保留最新、删掉最旧', k.newest === true && k.oldest === false);

// 4) 缓存读写还正常
const okPath = await ev(`(async () => {
  await window.__bg.cacheSet('qa-key', '你好');
  const got = await window.__bg.cacheGetMany(['qa-key']);
  return JSON.stringify({ text: got[0] && got[0].text });
})()`);
check('写入后能读回', JSON.parse(okPath).text === '你好', okPath);

console.log('\n' + results.filter(r=>r.ok).length + '/' + results.length + ' 通过');
try{ ws.close(); }catch{} p.kill('SIGKILL');
process.exit(results.every(r=>r.ok) ? 0 : 1);
