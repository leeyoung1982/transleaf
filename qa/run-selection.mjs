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
const mouse = (type,x,y,extra={}) => send('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1,...extra},S);
const wait = (ms)=>new Promise(r=>setTimeout(r,ms));

await send('Emulation.setDeviceMetricsOverride',{width:1100,height:600,deviceScaleFactor:1,mobile:false},S);
const loaded = new Promise(res=>{ const h=(e)=>{ const m=JSON.parse(e.data); if(m.method==='Page.loadEventFired'&&m.sessionId===S){ ws.removeEventListener('message',h); res(); } }; ws.addEventListener('message',h); });
await send('Page.navigate',{url:'http://127.0.0.1:8787/article?s=1'},S);
await loaded; await wait(300);

const stub = fs.readFileSync(process.cwd()+'/stub.js','utf8');
const content = ("Object.defineProperty(navigator,'language',{get:()=>'zh-CN',configurable:true});\n" + fs.readFileSync(process.cwd() + '/../extension/i18n.js', 'utf8') + '\n' + fs.readFileSync(process.cwd()+'/../extension/content.js','utf8'));
await ev(stub); await ev(content);

const results=[]; const check=(n,ok,d)=>{ results.push({n,ok}); console.log((ok?'PASS ':'FAIL ')+n+(d?'  → '+d:'')); };

// 找一个词的位置
const box = JSON.parse(await ev(`(() => {
  const p = document.querySelectorAll('p')[0];
  const node = p.firstChild;
  const i = node.textContent.indexOf('translation');
  const r = document.createRange(); r.setStart(node,i); r.setEnd(node,i+11);
  const b = r.getBoundingClientRect();
  return JSON.stringify({x:b.x,y:b.y,w:b.width,h:b.height});
})()`));
console.log('目标词位置:', box);

// 拖选这个词
await mouse('mousePressed', box.x+2, box.y+box.h/2);
await mouse('mouseMoved', box.x+box.w-2, box.y+box.h/2, {button:'left'});
await mouse('mouseReleased', box.x+box.w-2, box.y+box.h/2);
await wait(300);

const selState = await ev(`(() => {
  const host = document.querySelector('[data-butea-ui="selection"]');
  const sel = window.getSelection().toString();
  if (!host) return JSON.stringify({ host:false, sel });
  const pill = host.shadowRoot.querySelector('.pill');
  const r = pill.getBoundingClientRect();
  return JSON.stringify({ host:true, sel, pill: pill.textContent, rect:[Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)], inView: r.top>=0 && r.bottom<=innerHeight });
})()`);
console.log('划词后:', selState);
check('划词出现胶囊', JSON.parse(selState).host === true);
check('胶囊在视口内', JSON.parse(selState).inView === true);

// 点击胶囊
const ps = JSON.parse(selState);
await mouse('mousePressed', ps.rect[0]+ps.rect[2]/2, ps.rect[1]+ps.rect[3]/2);
await mouse('mouseReleased', ps.rect[0]+ps.rect[2]/2, ps.rect[1]+ps.rect[3]/2);
await wait(500);

const cardState = await ev(`(() => {
  const host = document.querySelector('[data-butea-ui="selection"]');
  if (!host) return JSON.stringify({card:false});
  const card = host.shadowRoot.querySelector('.card');
  if (!card) return JSON.stringify({card:false});
  const r = card.getBoundingClientRect();
  return JSON.stringify({ card:true, text: card.innerText.replace(/\\n/g,' | ').slice(0,80),
    rect:[Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)],
    insideViewport: r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight });
})()`);
console.log('点胶囊后:', cardState);
check('弹出翻译卡片', JSON.parse(cardState).card === true);

const cardFoot = await ev(`(() => {
  const h = document.querySelector('[data-butea-ui="selection"]');
  if (!h) return 'no host';
  const card = h.shadowRoot.querySelector('.card');
  if (!card) return 'no card';
  const model = card.querySelector('.srcmodel');
  const status = card.querySelector('.foot span');
  return JSON.stringify({ model: model ? model.textContent : null, status: status ? status.textContent : null,
    body: card.querySelector('.body').textContent.slice(0, 20) });
})()`);
console.log('卡片页脚:', cardFoot);
const cf = JSON.parse(cardFoot);
check('卡片显示翻译模型', cf.model === 'Stub-MT', cf.model);
check('卡片不再弹页面横幅', await ev(`!document.getElementById('butea-notice')`) === true);
check('卡片显示耗时与成本', /s$/.test(cf.status || '') && /¥/.test(cf.status || ''), cf.status);
check('卡片不超出视口', JSON.parse(cardState).insideViewport === true);

// 滚动跟随
const cardTop1 = await ev(`(() => { const h = document.querySelector('[data-butea-ui="selection"]'); return h ? Math.round(h.getBoundingClientRect().top) : null; })()`);
await ev(`window.scrollTo(0, 160)`);
await wait(300);
const afterScroll = await ev(`(() => {
  const h = document.querySelector('[data-butea-ui="selection"]');
  return h ? Math.round(h.getBoundingClientRect().top) : null;
})()`);
console.log('滚动前后卡片 top:', cardTop1, '→', afterScroll);
check('滚动时卡片跟随（不消失）', cardTop1 !== null && afterScroll !== null && Math.abs((cardTop1 - 160) - afterScroll) <= 4, cardTop1 + ' → ' + afterScroll);

await ev(`window.scrollTo(0, document.documentElement.scrollHeight)`);
await wait(300);
const gone = await ev(`!!document.querySelector('[data-butea-ui="selection"]')`);
check('滚出视口后自动收起', gone === false);
await ev(`window.scrollTo(0, 0)`);
await wait(200);

// 滚动后再点胶囊：卡片要出现在词的当前位置
const target2 = JSON.parse(await ev(`(() => {
  const p = [...document.querySelectorAll('p')].find(x => x.textContent.includes('batching'));
  const node = p.firstChild;
  const i = node.textContent.indexOf('batching');
  const r = document.createRange(); r.setStart(node,i); r.setEnd(node,i+7);
  const b = r.getBoundingClientRect();
  return JSON.stringify({x:b.x,y:b.y,w:b.width,h:b.height});
})()`));
await mouse('mousePressed', target2.x+2, target2.y+target2.h/2);
await mouse('mouseMoved', target2.x+target2.w-2, target2.y+target2.h/2);
await mouse('mouseReleased', target2.x+target2.w-2, target2.y+target2.h/2);
await wait(250);
await ev(`window.scrollTo(0, 90)`);
await wait(250);
const pillNow = JSON.parse(await ev(`(() => {
  const h = document.querySelector('[data-butea-ui="selection"]');
  if (!h) return JSON.stringify({ok:false});
  const r = h.shadowRoot.querySelector('.pill').getBoundingClientRect();
  return JSON.stringify({ok:true, x:r.x, y:r.y, w:r.width, h:r.height});
})()`));
check('滚动后胶囊还在', pillNow.ok === true);
if (pillNow.ok) {
  await mouse('mousePressed', pillNow.x + pillNow.w/2, pillNow.y + pillNow.h/2);
  await mouse('mouseReleased', pillNow.x + pillNow.w/2, pillNow.y + pillNow.h/2);
  await wait(400);
  const nearWord = await ev(`(() => {
    const h = document.querySelector('[data-butea-ui="selection"]');
    if (!h) return 'no host';
    const card = h.shadowRoot.querySelector('.card');
    const r = card.getBoundingClientRect();
    const p = [...document.querySelectorAll('p')].find(x => x.textContent.includes('batching'));
    const i = p.firstChild.textContent.indexOf('batching');
    const range = document.createRange(); range.setStart(p.firstChild, i); range.setEnd(p.firstChild, i+7);
    const w = range.getBoundingClientRect();
    return JSON.stringify({ gap: Math.round(Math.abs(r.top - (w.bottom + 10))), cardTop: Math.round(r.top), wordBottom: Math.round(w.bottom) });
  })()`);
  console.log('滚动后点胶囊:', nearWord);
  const nw = JSON.parse(nearWord);
  check('卡片出现在滚动后的位置', nw.gap <= 12, 'gap=' + nw.gap);
}

// Esc 关闭
await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27},S);
await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27},S);
await wait(200);
const afterEsc = await ev(`!!document.querySelector('[data-butea-ui="selection"]')`);
check('Esc 关闭划词卡片', afterEsc === false);

// textarea 里划词不该弹
await ev(`(() => { const ta = document.createElement('textarea'); ta.id='qa-ta'; ta.value='hello world this is a textarea'; document.body.append(ta); ta.focus(); ta.select(); })()`);
await wait(100);
const inTextarea = await ev(`(() => {
  const ta = document.getElementById('qa-ta');
  const r = ta.getBoundingClientRect();
  const host = document.querySelector('[data-butea-ui="selection"]');
  return JSON.stringify({ host: !!host, taRect: [Math.round(r.x), Math.round(r.y)] });
})()`);
console.log('textarea:', inTextarea);

// 数字/纯符号不弹
const symSel = await ev(`(() => {
  const p = document.querySelectorAll('p')[1];
  const node = p.firstChild;
  const i = node.textContent.indexOf('single');
  const r = document.createRange(); r.setStart(node,i); r.setEnd(node,i+6);
  const b = r.getBoundingClientRect();
  return JSON.stringify({x:b.x,y:b.y,w:b.width,h:b.height});
})()`);
const sb = JSON.parse(symSel);
await mouse('mousePressed', sb.x+2, sb.y+sb.h/2);
await mouse('mouseMoved', sb.x+sb.w-2, sb.y+sb.h/2);
await mouse('mouseReleased', sb.x+sb.w-2, sb.y+sb.h/2);
await wait(250);
const pill2 = await ev(`(() => { const h = document.querySelector('[data-butea-ui="selection"]'); if(!h) return false; const r = h.shadowRoot.querySelector('.pill').getBoundingClientRect(); return JSON.stringify([Math.round(r.x),Math.round(r.y)]); })()`);
console.log('第二个词胶囊位置:', pill2);

const shot = await send('Page.captureScreenshot',{format:'png'},S);
fs.writeFileSync(process.cwd()+'/qa-sel.png', Buffer.from(shot.data,'base64'));
console.log('\n'+results.filter(r=>r.ok).length+'/'+results.length+' 通过');
try { ws.close(); } catch {}
p.kill('SIGKILL');
