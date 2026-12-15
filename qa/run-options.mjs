// 设置页冒烟：备选模型字段是否渲染、切服务商是否套预设、保存是否落盘
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = Number(process.env.QA_PORT || 9670);
const PROF = process.cwd() + '/prof-' + process.pid;

const p = spawn(CHROME, ['--headless=new','--no-sandbox','--disable-gpu','--no-first-run',
  '--disable-crash-reporter','--disable-breakpad','--hide-scrollbars',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROF}`,
  '--window-size=1000,1200','about:blank'],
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

// 在文档脚本之前装 chrome.* 桩
await send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(navigator,'language',{get:()=>'zh-CN',configurable:true});(() => {
  const seed = { butea_settings: {
    provider: 'local-hy', apiKey: '', model: 'hy-mt3-30b-a3b', baseUrl: 'http://127.0.0.1:8787/v1',
    targetLang: '简体中文', mode: 'bilingual', autoTranslate: false, selectionEnabled: true, siteAuto: {},
    fallbackEnabled: true, fallbackProvider: 'qwen-mt-cn', fallbackApiKey: 'fb-key',
    fallbackModel: 'qwen-mt-flash', fallbackBaseUrl: 'https://maas.qianwenaiapi.com/compatible-mode/v1'
  } };
  const mem = JSON.parse(JSON.stringify(seed));
  mem.butea_last_used = { label: 'Qwen-MT-Flash', model: 'qwen-mt-flash', provider: 'qwen-mt-cn', used: 'fallback', at: 1796690000000 };
  window.__store = mem;
  window.chrome = {
    storage: { local: {
      get: async (k) => {
        if (!k) return { ...mem };
        if (Array.isArray(k)) { const o = {}; k.forEach((x) => { o[x] = mem[x]; }); return o; }
        return { [k]: mem[k] };
      },
      set: async (o) => { Object.assign(mem, o); },
      remove: async (k) => { delete mem[k]; },
    }, onChanged: { addListener() {} } },
    runtime: { id: 'qa', getURL: (x) => x, getManifest: () => ({ version: '0.0.0' }), sendMessage: async () => ({}), onMessage: { addListener() {} }, openOptionsPage() {} },
    tabs: { query: async () => [], create: async () => ({}), sendMessage: async () => ({}) },
  };
})();` }, S);

const loaded = new Promise(res=>{ const h=(e)=>{ const m=JSON.parse(e.data); if(m.method==='Page.loadEventFired'&&m.sessionId===S){ ws.removeEventListener('message',h); res(); } }; ws.addEventListener('message',h); });
await send('Page.navigate',{url:'file://' + process.cwd() + '/../extension/options.html'},S);
await loaded; await wait(600);

const results=[]; const check=(n,ok,d)=>{ results.push({n,ok}); console.log((ok?'PASS ':'FAIL ')+n+(d?'  → '+d:'')); };

const fields = await ev(`JSON.stringify({
  hasPanel: !!document.querySelector('#fallbackProvider'),
  providerOpts: document.querySelectorAll('#provider option').length,
  fallbackOpts: document.querySelectorAll('#fallbackProvider option').length,
  enabled: document.querySelector('#fallbackEnabled').value,
  provider: document.querySelector('#fallbackProvider').value,
  model: document.querySelector('#fallbackModel').value,
  key: document.querySelector('#fallbackApiKey').value,
})`);
console.log('字段:', fields);
const f = JSON.parse(fields);
check('备选面板存在', f.hasPanel === true);
check('服务商列表复用', f.fallbackOpts === f.providerOpts && f.providerOpts > 5, f.fallbackOpts + ' 项');
check('回填已保存的备选配置', f.enabled === 'true' && f.provider === 'qwen-mt-cn' && f.model === 'qwen-mt-flash' && f.key === 'fb-key');

const lastUsed = await ev(`(document.querySelector('#lastUsed') || {}).textContent || ''`);
console.log('上次使用:', lastUsed);
check('显示上次使用的模型与来源', /Qwen-MT-Flash/.test(lastUsed) && /备选接管/.test(lastUsed), lastUsed);

// 本地服务健康探测
await ev(`(() => { document.querySelector('#baseUrl').value = 'http://127.0.0.1:8787/v1'; return probeLocal(); })()`);
await new Promise((r) => setTimeout(r, 600));
const localStatus = await ev(`(document.querySelector('#localStatus') || {}).textContent || ''`);
console.log('本地探测:', localStatus);
check('本地模型在线状态可见', /在线/.test(localStatus), localStatus);

// 切服务商 → 套预设
await ev(`(() => { const s = document.querySelector('#fallbackProvider'); s.value = 'deepseek'; s.dispatchEvent(new Event('change', {bubbles:true})); })()`);
await wait(150);
const after = JSON.parse(await ev(`JSON.stringify({ model: document.querySelector('#fallbackModel').value, url: document.querySelector('#fallbackBaseUrl').value })`));
console.log('切到 deepseek:', after);
check('切服务商自动带出模型和地址', after.model === 'deepseek-chat' && after.url.includes('deepseek.com'), after.model);

// readForm 带上备选字段
const form = JSON.parse(await ev(`JSON.stringify(readForm())`));
check('readForm 含备选字段', form.fallbackModel === 'deepseek-chat' && form.fallbackEnabled === true);
check('换备用服务商时不带走上一家的 Key', form.fallbackApiKey === '', form.fallbackApiKey);

// 关闭开关 → 保存 → 落盘
await ev(`(() => { const s = document.querySelector('#fallbackEnabled'); s.value = 'false'; s.dispatchEvent(new Event('change', {bubbles:true})); })()`);
await wait(700);
const stored = JSON.parse(await ev(`JSON.stringify(window.__store.butea_settings)`));
check('保存后开关关闭', stored.fallbackEnabled === false, String(stored.fallbackEnabled));
check('保存后备选模型持久化', stored.fallbackModel === 'deepseek-chat', stored.fallbackModel);
check('主模型配置没被改坏', stored.provider === 'local-hy' && stored.model === 'hy-mt3-30b-a3b');

await ev(`document.querySelector('#advanced').open = true; document.querySelector('#fallbackProvider').scrollIntoView({block:'center'}); 1`);
await wait(300);
const shot = await send('Page.captureScreenshot',{format:'png'},S);
fs.writeFileSync(process.cwd() + '/qa-options.png', Buffer.from(shot.data,'base64'));

console.log('\n' + results.filter(r=>r.ok).length + '/' + results.length + ' 通过');
try{ ws.close(); }catch{}
process.exit(results.every(r=>r.ok) ? 0 : 1);
