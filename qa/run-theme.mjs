// 译文配色：浅色页面 / 深色页面各验一次（不依赖系统主题）
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = Number(process.env.QA_PORT || 9670);
const PROF = process.cwd() + '/prof-' + process.pid;

const p = spawn(CHROME, ['--headless=new','--no-sandbox','--disable-gpu','--no-first-run',
  '--disable-crash-reporter','--disable-breakpad','--hide-scrollbars',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROF}`,
  '--window-size=1000,800','about:blank'],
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
await send('Emulation.setDeviceMetricsOverride',{width:1000,height:800,deviceScaleFactor:1,mobile:false},S);
// 系统切到深色时无头浏览器会跟着变，固定成浅色，结果才不随时间变化
await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'light'}]},S);
const stub = fs.readFileSync(process.cwd()+'/stub.js','utf8');
const content = ("Object.defineProperty(navigator,'language',{get:()=>'zh-CN',configurable:true});\n" + fs.readFileSync(process.cwd() + '/../extension/i18n.js', 'utf8') + '\n' + fs.readFileSync(process.cwd()+'/../extension/content.js','utf8'));
const nav = async (url) => { const loaded = new Promise(res=>{ const h=(e)=>{ const m=JSON.parse(e.data); if(m.method==='Page.loadEventFired'&&m.sessionId===S){ ws.removeEventListener('message',h); res(); } }; ws.addEventListener('message',h); }); await send('Page.navigate',{url},S); await loaded; await wait(250); };

const results=[]; const check=(n,ok,d)=>{ results.push({n,ok}); console.log((ok?'PASS ':'FAIL ')+n+(d?'  → '+d:'')); };

for (const [path, expect] of [['/article', 'light'], ['/dark', 'dark']]) {
  await nav('http://127.0.0.1:8787' + path + '?th=' + Date.now());
  await ev(stub); await ev(content);
  await ev(`window.__qaSend({type:'toggle'})`);
  await wait(900);
  const got = await ev(`(() => {
    const host = document.querySelector('.butea-host');
    if (!host) return JSON.stringify({ found:false });
    const box = host.shadowRoot.querySelector('.box');
    const cs = getComputedStyle(box);
    return JSON.stringify({ found:true, theme: host.getAttribute('data-theme'), color: cs.color,
      bg: getComputedStyle(document.body).backgroundColor });
  })()`);
  console.log(path, got);
  const g = JSON.parse(got);
  check(`${path} 主机标了正确的主题`, g.found && g.theme === expect, g.theme);
  if (expect === 'dark') check('深色页面译文用浅色', g.color === 'rgb(185, 185, 194)', g.color);
  else check('浅色页面译文用灰色', g.color === 'rgb(107, 114, 128)', g.color);
  await ev(`window.__qaSend({type:'toggle'})`);
  await wait(200);
}

console.log('\n' + results.filter(r=>r.ok).length + '/' + results.length + ' 通过');
try{ ws.close(); }catch{}
process.exit(results.every(r=>r.ok) ? 0 : 1);
