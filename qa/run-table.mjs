// 表格页：验证 td/th 里插译文的方式不破坏排版，仅译文模式能隐藏原文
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

await send('Emulation.setDeviceMetricsOverride',{width:1100,height:900,deviceScaleFactor:1,mobile:false},S);
const loaded = new Promise(res=>{ const h=(e)=>{ const m=JSON.parse(e.data); if(m.method==='Page.loadEventFired'&&m.sessionId===S){ ws.removeEventListener('message',h); res(); } }; ws.addEventListener('message',h); });
await send('Page.navigate',{url:'http://127.0.0.1:8787/table?t=' + Date.now()},S);
await loaded; await wait(250);
await ev(fs.readFileSync(process.cwd()+'/stub.js','utf8'));
await ev(("Object.defineProperty(navigator,'language',{get:()=>'zh-CN',configurable:true});\n" + fs.readFileSync(process.cwd() + '/../extension/i18n.js', 'utf8') + '\n' + fs.readFileSync(process.cwd()+'/../extension/content.js','utf8')));

const results=[]; const check=(n,ok,d)=>{ results.push({n,ok}); console.log((ok?'PASS ':'FAIL ')+n+(d?'  → '+d:'')); };
const measure = () => ev(`(() => {
  const t = document.querySelector('table');
  const rows = [...t.rows].map(r => Math.round(r.getBoundingClientRect().height));
  const cells = [...t.rows[0].cells].map(c => Math.round(c.getBoundingClientRect().width));
  return JSON.stringify({ w: Math.round(t.getBoundingClientRect().width), rows, cells });
})()`);

const before = JSON.parse(await measure());
console.log('翻译前表格:', JSON.stringify(before));

await ev(`window.__qaSend({type:'toggle'})`);
await wait(900);
const afterTr = JSON.parse(await measure());
console.log('双语表格  :', JSON.stringify(afterTr));

const inCells = await ev(`(() => {
  const hosts = [...document.querySelectorAll('.butea-host')];
  const inTable = hosts.filter(h => h.parentElement && ['TD','TH'].includes(h.parentElement.tagName));
  return JSON.stringify({ hosts: hosts.length, inCells: inTable.length });
})()`);
console.log('译文位置:', inCells);
check('表格单元格都插了译文', JSON.parse(inCells).inCells >= 12, JSON.parse(inCells).inCells + ' 个');
check('双语模式表格不变形', Math.abs(afterTr.w - before.w) <= 2, before.w + ' → ' + afterTr.w);
check('双语模式行高不被压扁', afterTr.rows.every((h,i) => h >= before.rows[i]), before.rows.join(',') + ' → ' + afterTr.rows.join(','));

await ev(`window.__qaSend({type:'setMode', mode:'translation'})`);
await wait(300);
const trOnly = JSON.parse(await measure());
const hidden = await ev(`(() => {
  const td = document.querySelector('tbody td');
  const wrap = td.querySelector(':scope > [data-butea-wrap]');
  return JSON.stringify({ wrap: !!wrap, wrapDisplay: wrap ? getComputedStyle(wrap).display : null, tdText: td.innerText.trim().slice(0,40) });
})()`);
console.log('仅译文:', JSON.stringify(trOnly), hidden);
check('仅译文隐藏了原始单元格文本', JSON.parse(hidden).wrapDisplay === 'none');
check('仅译文表格仍有内容', trOnly.rows.every((h) => h > 0) && trOnly.rows.length === before.rows.length);
check('仅译文表格不变形', Math.abs(trOnly.w - before.w) <= 2, before.w + ' → ' + trOnly.w);

await ev(`window.__qaSend({type:'toggle'})`);
await wait(400);
const restored = await ev(`(() => {
  const td = document.querySelector('tbody td');
  return JSON.stringify({
    hosts: document.querySelectorAll('.butea-host').length,
    wrap: document.querySelectorAll('[data-butea-wrap]').length,
    tdText: td.innerText.trim().slice(0,30),
    display: getComputedStyle(td).display
  });
})()`);
console.log('还原后:', restored);
const r = JSON.parse(restored);
check('还原后表格回到原文', r.hosts === 0 && r.wrap === 0 && r.tdText.startsWith('North America'));

console.log('\n' + results.filter(r=>r.ok).length + '/' + results.length + ' 通过');
const shot = await send('Page.captureScreenshot',{format:'png'},S);
fs.writeFileSync(process.cwd()+'/qa-table.png', Buffer.from(shot.data,'base64'));
try{ ws.close(); }catch{} p.kill('SIGKILL');
process.exit(results.every(r=>r.ok) ? 0 : 1);
