// 扩展弹窗：模型下拉能开、能列两个模型、点了能换主模型
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = Number(process.env.QA_PORT || 9670);
const PROF = process.cwd() + '/prof-' + process.pid;

const p = spawn(CHROME, ['--headless=new','--no-sandbox','--disable-gpu','--no-first-run',
  '--disable-crash-reporter','--disable-breakpad','--hide-scrollbars',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROF}`,
  '--window-size=420,720','about:blank'],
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
const ev = async (e) => { const r = await send('Runtime.evaluate',{expression:e,awaitPromise:true,returnByValue:true,userGesture:true},S); if(r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0,400)); return r.result.value; };
const wait = (ms)=>new Promise(r=>setTimeout(r,ms));

await send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(navigator,'language',{get:()=>'zh-CN',configurable:true});(() => {
  const seed = {
    provider: 'local-hy', apiKey: '', model: 'hy-mt3-30b-a3b', baseUrl: 'http://127.0.0.1:8787/v1',
    targetLang: '简体中文', mode: 'bilingual', autoTranslate: false, selectionEnabled: true, siteAuto: {},
    fallbackEnabled: true, fallbackProvider: 'qwen-mt-cn', fallbackApiKey: 'fb-key',
    fallbackModel: 'qwen-mt-flash', fallbackBaseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1'
  };
  const mem = { butea_settings: JSON.parse(JSON.stringify(seed)) };
  window.__store = mem;
  window.chrome = {
    storage: { local: {
      get: async (k) => {
        if (!k) return { ...mem };
        if (Array.isArray(k)) { const o = {}; k.forEach((x) => { o[x] = mem[x]; }); return o; }
        return { [k]: mem[k] };
      },
      set: async (o) => { Object.assign(mem, o); },
    }, session: { get: async () => ({}), set: async () => {} }, onChanged: { addListener() {} } },
    runtime: { id: 'qa', getURL: (x) => x, openOptionsPage: () => { window.__opened = true; },
      sendMessage: async () => ({}), onMessage: { addListener() {} } },
    tabs: { query: async () => [{ id: 1, url: 'https://example.com/a' }],
      sendMessage: async () => ({ supported: true, active: true, mode: 'bilingual', translated: 5, cached: 1, cost: 0.0012 }),
      create: async () => ({}) },
  };
})();` }, S);

const loaded = new Promise(res=>{ const h=(e)=>{ const m=JSON.parse(e.data); if(m.method==='Page.loadEventFired'&&m.sessionId===S){ ws.removeEventListener('message',h); res(); } }; ws.addEventListener('message',h); });
await send('Page.navigate',{url:'file://' + process.cwd() + '/../extension/popup.html'},S);
await loaded; await wait(500);

const results=[]; const check=(n,ok,d)=>{ results.push({n,ok}); console.log((ok?'PASS ':'FAIL ')+n+(d?'  → '+d:'')); };

const label = await ev(`document.querySelector('#providerLabel').textContent`);
check('弹窗显示当前模型名', /hy-mt3/i.test(label) && /▾/.test(label), label);

await ev(`document.querySelector('#providerLabel').click()`);
await wait(120);
const menu = JSON.parse(await ev(`JSON.stringify({
  open: !document.querySelector('#modelMenu').hidden,
  items: [...document.querySelectorAll('#modelList .model-item')].map(b => b.textContent.replace(/\\s+/g,' ').trim())
})`));
console.log('菜单:', JSON.stringify(menu));
check('点模型名能展开菜单', menu.open === true);
check('菜单里列出主模型与备选', menu.items.length === 2 && /hy-mt3/i.test(menu.items[0]) && /Qwen-MT-Flash/.test(menu.items[1]), menu.items.join(' / '));

// 切到备选
await ev(`document.querySelectorAll('#modelList .model-item')[1].click()`);
await wait(300);
const after = JSON.parse(await ev(`JSON.stringify({
  provider: window.__store.butea_settings.provider,
  model: window.__store.butea_settings.model,
  fallbackProvider: window.__store.butea_settings.fallbackProvider,
  label: document.querySelector('#providerLabel').textContent
})`));
console.log('切换后:', JSON.stringify(after));
check('切换后主模型变成云端', after.provider === 'qwen-mt-cn' && after.model === 'qwen-mt-flash', after.provider + '/' + after.model);
check('原来的主模型退为备选', after.fallbackProvider === 'local-hy', after.fallbackProvider);
check('弹窗标签跟着变', /Qwen-MT-Flash/.test(after.label), after.label);

const shot = await send('Page.captureScreenshot',{format:'png'},S);
fs.writeFileSync(process.cwd() + '/qa-popup.png', Buffer.from(shot.data,'base64'));

console.log('\n' + results.filter(r=>r.ok).length + '/' + results.length + ' 通过');
try{ ws.close(); }catch{}
process.exit(results.every(r=>r.ok) ? 0 : 1);
