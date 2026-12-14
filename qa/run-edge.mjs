import { spawn } from 'node:child_process';
import fs from 'node:fs';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = Number(process.env.QA_PORT || 9670);
const PROF = process.cwd() + '/prof-' + process.pid;
const p = spawn(CHROME, ['--headless=new','--no-sandbox','--disable-gpu','--no-first-run',
  '--disable-crash-reporter','--disable-breakpad','--hide-scrollbars',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROF}`,
  '--window-size=1100,900','about:blank'],
  { stdio:['ignore','pipe','pipe'], env:{...process.env, TMPDIR: PROF + '/tmp'} });
p.stderr.on('data',()=>{});
process.on('exit', () => { try { p.kill('SIGKILL'); } catch (_) {} });
let info;
for (let i=0;i<200;i++){ try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; } catch { await new Promise(r=>setTimeout(r,100)); } }
const ws = new WebSocket(info.webSocketDebuggerUrl);
await new Promise((res,rej)=>{ ws.onopen=res; ws.onerror=rej; });
let id=0; const pending=new Map();
ws.onmessage = ev => { const m=JSON.parse(ev.data); if(m.id&&pending.has(m.id)){ const {resolve,reject}=pending.get(m.id); pending.delete(m.id); m.error?reject(new Error(JSON.stringify(m.error))):resolve(m.result);} };
const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{ const mid=++id; pending.set(mid,{resolve,reject}); ws.send(JSON.stringify({id:mid,method,params,sessionId})); });
const { targetId } = await send('Target.createTarget',{url:'about:blank'});
const { sessionId:S } = await send('Target.attachToTarget',{targetId,flatten:true});
await send('Page.enable',{},S); await send('Runtime.enable',{},S);
const ev = async (e) => { const r = await send('Runtime.evaluate',{expression:e,awaitPromise:true,returnByValue:true,userGesture:true},S); if(r.exceptionDetails) throw new Error('EVAL '+JSON.stringify(r.exceptionDetails).slice(0,400)); return r.result.value; };
const wait = (ms)=>new Promise(r=>setTimeout(r,ms));
const nav = async (url) => { const loaded = new Promise(res=>{ const h=(e)=>{ const m=JSON.parse(e.data); if(m.method==='Page.loadEventFired'&&m.sessionId===S){ ws.removeEventListener('message',h); res(); } }; ws.addEventListener('message',h); }); await send('Page.navigate',{url},S); await loaded; await wait(250); };

await send('Emulation.setDeviceMetricsOverride',{width:1100,height:900,deviceScaleFactor:1,mobile:false},S);
const stub = fs.readFileSync(process.cwd()+'/stub.js','utf8');
const content = ("Object.defineProperty(navigator,'language',{get:()=>'zh-CN',configurable:true});\n" + fs.readFileSync(process.cwd() + '/../extension/i18n.js', 'utf8') + '\n' + fs.readFileSync(process.cwd()+'/../extension/content.js','utf8'));

// ---- A. div 布局页面 ----
await nav('http://127.0.0.1:8787/divs?t=' + Date.now());
await ev(stub); await ev(content);
const t0 = Date.now();
const st = await ev(`window.__qaSend({ type: 'toggle' })`);
await wait(800);
const divReport = await ev(`(() => {
  const hosts = [...document.querySelectorAll('.butea-host')];
  const allText = document.body.innerText.length;
  const prose = [...document.querySelectorAll('div')].filter(d => {
    const own = [...d.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim();
    return own.length > 40;
  }).map(d => own(d));
  function own(){}
  return JSON.stringify({
    hosts: hosts.length,
    divsWithProse: [...document.querySelectorAll('div')].filter(d => [...d.childNodes].some(n => n.nodeType===3 && n.textContent.trim().length > 40)).length,
    longP: (() => { const p = [...document.querySelectorAll('p')].find(x => x.innerText.length > 4000); return p ? (p.innerText.length + '/' + (p.hasAttribute('data-butea-src') ? 'translated' : 'SKIPPED')) : 'no long p'; })(),
    hud: (document.getElementById('butea-hud')||{}).textContent
  });
})()`);
console.log('A. div 布局:', divReport, '（toggle 返回 count=' + (st && st.count) + '）');

// ---- B. 重复开关是否重复插入 ----
await nav('http://127.0.0.1:8787/article?d=' + Date.now());
await ev(stub); await ev(content);
for (let i=0;i<3;i++) {
  await ev(`window.__qaSend({ type: 'toggle' })`); await wait(500);
  await ev(`window.__qaSend({ type: 'toggle' })`); await wait(300);
}
await ev(`window.__qaSend({ type: 'toggle' })`); await wait(800);
const dup = await ev(`JSON.stringify({ hosts: document.querySelectorAll('.butea-host').length, src: document.querySelectorAll('[data-butea-src]').length })`);
console.log('B. 三次开关后:', dup);

// ---- C. 长页面提取耗时 ----
const perf = await ev(`(() => {
  const t = performance.now();
  // 直接看一次完整 collect：toggle 一次并计时
  return 'n/a';
})()`);

// ---- D. 仅译文模式下列表是否重复 ----
await ev(`window.__qaSend({ type: 'setMode', mode: 'translation' })`);
await wait(200);
const trMode = await ev(`(() => {
  const li = document.querySelector('li');
  const host = li ? li.querySelector('.butea-host') : null;
  return JSON.stringify({
    liDisplay: li ? getComputedStyle(li).display : null,
    liVisibleText: li ? li.innerText.replace(/\\s+/g,' ').slice(0,60) : null,
    hostInsideLi: !!host
  });
})()`);
console.log('D. 仅译文 + 列表:', trMode);

// E. 长段落分块：同一个 host 内多块，除第一块外都带 chunk 类
await nav('http://127.0.0.1:8787/divs?c=' + Date.now());
await ev(stub); await ev(content);
await ev(`window.__qaSend({ type: 'toggle' })`);
await wait(1200);
const chunkInfo = await ev(`(() => {
  const longP = [...document.querySelectorAll('p')].find(p => p.innerText.length > 4000);
  const host = longP && longP.nextElementSibling;
  if (!host) return JSON.stringify({ found: false });
  const boxes = [...host.shadowRoot.querySelectorAll('.box')];
  return JSON.stringify({
    found: true, boxes: boxes.length,
    chunks: boxes.filter(b => b.classList.contains('chunk')).length,
    firstIsChunk: boxes[0] && boxes[0].classList.contains('chunk'),
    marginTop: boxes[1] ? getComputedStyle(boxes[1]).marginTop : null
  });
})()`);
console.log('E. 长段落分块:', chunkInfo);
const ci = JSON.parse(chunkInfo);
console.log(ci.found && ci.boxes >= 2 && ci.chunks === ci.boxes - 1 && !ci.firstIsChunk && ci.marginTop === '0px' ? 'PASS 长段落分块样式连续' : 'FAIL 长段落分块样式');

// F. 乱序返回时，分块仍按原文顺序拼装
await nav('http://127.0.0.1:8787/chunks?f=' + Date.now());
await ev(stub); await ev(content);
await ev(`window.__qaReverse = true`);
const r = await ev(`window.__qaSend({ type: 'toggle' })`);
await wait(1500);
const order = await ev(`(() => {
  const host = document.querySelector('.butea-host');
  if (!host) return JSON.stringify({ found: false });
  const boxes = [...host.shadowRoot.querySelectorAll('.box .txt')].map(t => t.textContent);
  const nums = boxes.map(t => { const m = t.match(/Sentence number (\\d+)/); return m ? Number(m[1]) : null; });
  return JSON.stringify({ found: true, boxes: boxes.length, nums, ascending: nums.every((n,i) => i === 0 || (n !== null && nums[i-1] !== null && n > nums[i-1])) });
})()`);
console.log('F. 乱序返回拼装:', order, '（count=' + (r && r.count) + '）');
const od = JSON.parse(order);
console.log(od.found && od.boxes >= 2 && od.ascending ? 'PASS 乱序返回仍按原文顺序拼装' : 'FAIL 乱序拼装');
await ev(`window.__qaReverse = false`);

// G. X 长推文：不再整段丢弃，按句分块
await nav('http://127.0.0.1:8787/x?butea_platform=x&g=' + Date.now());
await ev(stub); await ev(content);
const xr = await ev(`window.__qaSend({ type: 'toggle' })`);
await wait(1200);
const xinfo = await ev(`(() => {
  const host = document.querySelector('.butea-host');
  if (!host) return JSON.stringify({ found: false });
  const boxes = [...host.shadowRoot.querySelectorAll('.box .txt')].map(t => t.textContent);
  return JSON.stringify({ found: true, boxes: boxes.length, first: boxes[0].slice(0, 40), last: boxes[boxes.length-1].slice(0, 40) });
})()`);
console.log('G. X 长推文:', xinfo, '（items=' + (xr && xr.count) + '）');
const xi = JSON.parse(xinfo);
console.log(xi.found && xi.boxes >= 2 ? 'PASS X 长推文已分块翻译' : 'FAIL X 长推文仍被跳过');

const shot = await send('Page.captureScreenshot',{format:'png'},S);
fs.writeFileSync(process.cwd()+'/qa-div.png', Buffer.from(shot.data,'base64'));
try { ws.close(); } catch {}
p.kill('SIGKILL');
