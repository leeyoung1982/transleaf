// 编辑器页面（SilverBullet / CodeMirror 形态）：划词可用、整页给明确提示
import { spawn } from 'node:child_process';
import fs from 'node:fs';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = Number(process.env.QA_PORT || 9670);
const PROF = process.cwd() + '/prof-' + process.pid;
const p = spawn(CHROME, ['--headless=new','--no-sandbox','--disable-gpu','--no-first-run','--disable-crash-reporter','--disable-breakpad','--hide-scrollbars',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROF}`, '--window-size=1000,700','about:blank'],
  { stdio:['ignore','pipe','pipe'], env:{...process.env, TMPDIR: PROF + '/tmp'} });
p.stderr.on('data',()=>{});
process.on('exit', () => { try { p.kill('SIGKILL'); } catch (_) {} });
let info; for (let i=0;i<200;i++){ try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await new Promise(r=>setTimeout(r,100)); } }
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
const mouse = (type,x,y)=>send('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1},S);
const stub = fs.readFileSync(process.cwd()+'/stub.js','utf8');
const content = ("Object.defineProperty(navigator,'language',{get:()=>'zh-CN',configurable:true});\n" + fs.readFileSync(process.cwd() + '/../extension/i18n.js', 'utf8') + '\n' + fs.readFileSync(process.cwd()+'/../extension/content.js','utf8'));
await send('Emulation.setDeviceMetricsOverride',{width:1000,height:700,deviceScaleFactor:1,mobile:false},S);
const loaded = new Promise(res=>{ const h=(e)=>{ const m=JSON.parse(e.data); if(m.method==='Page.loadEventFired'&&m.sessionId===S){ ws.removeEventListener('message',h); res(); } }; ws.addEventListener('message',h); });
await send('Page.navigate',{url:'http://127.0.0.1:8787/editor?e=' + Date.now()},S);
await loaded; await wait(250);
await ev(fs.readFileSync(process.cwd()+'/stub.js','utf8'));
await ev(("Object.defineProperty(navigator,'language',{get:()=>'zh-CN',configurable:true});\n" + fs.readFileSync(process.cwd() + '/../extension/i18n.js', 'utf8') + '\n' + fs.readFileSync(process.cwd()+'/../extension/content.js','utf8')));

const results=[]; const check=(n,ok,d)=>{ results.push({n,ok}); console.log((ok?'PASS ':'FAIL ')+n+(d?'  → '+d:'')); };

// 1. 编辑器里划词
const box = JSON.parse(await ev(`(() => {
  const line = document.querySelector('.cm-line');
  const node = line.firstChild;
  const i = node.textContent.indexOf('translation');
  const r = document.createRange(); r.setStart(node,i); r.setEnd(node,i+11);
  const b = r.getBoundingClientRect();
  return JSON.stringify({ x:b.x, y:b.y, w:b.width, h:b.height });
})()`));
await mouse('mousePressed', box.x+2, box.y+box.h/2);
await mouse('mouseMoved', box.x+box.w-2, box.y+box.h/2);
await mouse('mouseReleased', box.x+box.w-2, box.y+box.h/2);
await wait(300);
const pill = await ev(`(() => {
  const h = document.querySelector('[data-butea-ui="selection"]');
  return h ? (h.shadowRoot.querySelector('.pill') ? 'pill' : 'host-no-pill') : 'none';
})()`);
console.log('编辑器划词:', pill);
check('编辑器里能划词（不再被 contenteditable 拦掉）', pill === 'pill', pill);

// 2. 整页翻译给明确提示，不乱插节点
const st = await ev(`window.__qaSend({ type: 'toggle' })`);
await wait(500);
const hud = await ev(`(document.getElementById('butea-hud')||{}).textContent || ''`);
const hosts = await ev(`document.querySelectorAll('.butea-host').length`);
console.log('整页:', JSON.stringify({ hud, hosts, count: st && st.count }));
check('整页翻译给出「编辑器」提示', /编辑器/.test(hud), hud);
check('没有往编辑器里插译文节点', hosts === 0, String(hosts));

// 3. X 文章页：侧栏有 small contenteditable，不能被误判成编辑器
const loaded2 = new Promise(res=>{ const h=(e)=>{ const m=JSON.parse(e.data); if(m.method==='Page.loadEventFired'&&m.sessionId===S){ ws.removeEventListener('message',h); res(); } }; ws.addEventListener('message',h); });
await send('Page.navigate',{url:'http://127.0.0.1:8787/x-article?butea_platform=x&t=' + Date.now()},S);
await loaded2; await wait(250);
await ev(stub); await ev(content);
const xst = await ev(`window.__qaSend({ type: 'toggle' })`);
await wait(1200);
const xhud = await ev(`(document.getElementById('butea-hud')||{}).textContent || ''`);
const xhosts = await ev(`document.querySelectorAll('.butea-host').length`);
console.log('X 文章页:', JSON.stringify({ count: xst && xst.count, hosts: xhosts, hud: xhud.slice(0, 40) }));
check('X 文章页能整页翻译（不再误判为编辑器）', xhosts > 0, xhosts + ' 个译文块');
check('不再误报"编辑器页面"', !/编辑器/.test(xhud), xhud.slice(0, 40));
check('侧栏发帖框不会被翻译', await ev(`(() => { const c = document.querySelector('.compose'); const n = c && c.nextElementSibling; return !(n && n.classList.contains('butea-host')); })()`) === true);

console.log('\n' + results.filter(r=>r.ok).length + '/' + results.length + ' 通过');
try{ ws.close(); }catch{}
process.exit(results.every(r=>r.ok) ? 0 : 1);
