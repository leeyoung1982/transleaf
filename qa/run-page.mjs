import { spawn } from 'node:child_process';
import fs from 'node:fs';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = Number(process.env.QA_PORT || 9670);
const PROF = process.cwd() + '/prof-' + process.pid;

function startChrome(profile) {
  fs.mkdirSync(profile + '/tmp', { recursive: true });
  const p = spawn(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run',
    '--disable-crash-reporter', '--disable-breakpad', '--hide-scrollbars',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1100,900', 'about:blank'],
    { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, TMPDIR: profile + '/tmp' } });
  p.stderr.on('data', () => {});
  process.on('exit', () => { try { p.kill('SIGKILL'); } catch (_) {} });
  return p;
}

async function connect(p) {
  let info;
  for (let i = 0; i < 200; i++) {
    try { info = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json(); break; }
    catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  if (!info) throw new Error('chrome did not start');
  const ws = new WebSocket(info.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id); pending.delete(m.id);
      m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
    }
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const mid = ++id; pending.set(mid, { resolve, reject });
    ws.send(JSON.stringify({ id: mid, method, params, sessionId }));
  });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId: S } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, S);
  await send('Runtime.enable', {}, S);
  return {
    send: (m, p) => send(m, p, S),
    async goto(url) {
      const loaded = new Promise((res) => {
        const h = (ev) => { const m = JSON.parse(ev.data); if (m.method === 'Page.loadEventFired' && m.sessionId === S) { ws.removeEventListener('message', h); res(); } };
        ws.addEventListener('message', h);
      });
      await send('Page.navigate', { url }, S);
      await loaded;
      await new Promise((r) => setTimeout(r, 250));
    },
    async eval(expression) {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, S);
      if (r.exceptionDetails) throw new Error('EVAL ' + JSON.stringify(r.exceptionDetails).slice(0, 500));
      return r.result.value;
    },
    async mouse(type, x, y) { await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }, S); },
    async vp(w, h) { await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }, S); },
    async shot(path) {
      const r = await send('Page.captureScreenshot', { format: 'png' }, S);
      fs.writeFileSync(path, Buffer.from(r.data, 'base64'));
    },
    close() { try { ws.close(); } catch {} p.kill('SIGKILL'); },
  };
}

const results = [];
const check = (name, ok, detail) => { results.push({ name, ok, detail }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  → ' + detail : '')); };

const p = startChrome(PROF);
const t = await connect(p);

const stub = fs.readFileSync(process.cwd() + '/stub.js', 'utf8');
const content = ("Object.defineProperty(navigator,'language',{get:()=>'zh-CN',configurable:true});\n" + fs.readFileSync(process.cwd() + '/../extension/i18n.js', 'utf8') + '\n' + fs.readFileSync(process.cwd() + '/../extension/content.js', 'utf8'));
const RUN = 'r' + Date.now();

await t.vp(1100, 1000);
await t.goto('http://127.0.0.1:8787/article?' + RUN);
await t.eval(stub);
await t.eval(content);

const status = await t.eval(`window.__qaSend({ type: 'toggle' })`);
console.log('toggle status:', JSON.stringify(status));
await new Promise((r) => setTimeout(r, 600));

const snap = await t.eval(`(() => {
  const hosts = [...document.querySelectorAll('.butea-host')];
  const rows = hosts.map((h) => {
    const p = h.parentElement;
    let src = (p && ['LI', 'TD', 'TH'].includes(p.tagName)) ? p : h.previousElementSibling;
    if (!src) src = p;
    const t = h.shadowRoot.querySelector('.txt');
    return {
      tag: src ? src.tagName : '?',
      src: src ? (src.innerText || '').replace(/\\s+/g, ' ').slice(0, 30) : '',
      out: t ? t.textContent.slice(0, 34) : '',
    };
  });
  const hud = document.getElementById('butea-hud');
  return { hosts: hosts.length, hud: hud ? hud.textContent : null, rows };
})()`);

console.log('\n--- 渲染结果 ---');
snap.rows.forEach((r, i) => console.log(String(i + 1).padStart(2), r.tag.padEnd(10), '|', r.src.padEnd(30), '=>', r.out));

// 1. 每个 host 的译文是否对应它自己的原文（对齐）
let aligned = 0, misaligned = [];
snap.rows.forEach((r) => {
  const expect = '【译】' + r.src;
  if (r.out && r.out.replace(/\s+$/, '').slice(0, expect.length).startsWith(expect.slice(0, Math.min(expect.length, 18)))) aligned++;
  else misaligned.push(r);
});
check('译文与原文对齐', misaligned.length === 0, misaligned.length ? misaligned.length + ' 条错位' : aligned + ' 条全部对齐');

// 2. 覆盖率：页面里本该翻的块
const expectBlocks = await t.eval(`(() => {
  const sel = 'p,li,h1,h2,h3,h4,blockquote,figcaption,td,th,dd,dt';
  return [...document.querySelectorAll(sel)]
    .filter(el => !el.closest('pre,code,script,style,nav,footer,aside,[aria-hidden="true"]'))
    .filter(el => (el.innerText || '').trim().length > 1)
    .filter(el => { const t = (el.innerText || '').trim(); const han = (t.match(/[\u4e00-\u9fff]/g) || []).length; return !(han / t.length > 0.5); })
    .map(el => el.tagName + ':' + (el.innerText || '').trim().slice(0, 24));
})()`);
check('覆盖页面可翻块', snap.hosts >= expectBlocks.length, '期望≥' + expectBlocks.length + '，实际 ' + snap.hosts);
if (snap.hosts < expectBlocks.length) {
  const got = new Set(snap.rows.map((r) => r.src.slice(0, 24)));
  const missing = expectBlocks.filter((b) => ![...got].some((g) => b.includes(g) || g.includes(b.slice(3, 20))));
  console.log('   可能漏掉：', missing.slice(0, 6));
}

// 3. HUD 成本
check('HUD 显示成本', !!snap.hud && /¥/.test(snap.hud), snap.hud);

// 4. 模式切换：仅译文
await t.eval(`window.__qaSend({ type: 'setMode', mode: 'translation' })`);
await new Promise((r) => setTimeout(r, 150));
const tr = await t.eval(`(() => {
  const h = document.querySelector('h1');
  const host = document.querySelector('.butea-host');
  return JSON.stringify({ h1Display: getComputedStyle(h).display, hostDisplay: getComputedStyle(host).display, h1Text: h.innerText.slice(0, 20) });
})()`);
console.log('仅译文模式:', tr);
await t.eval(`window.__qaSend({ type: 'setMode', mode: 'bilingual' })`);

// 5. 动态内容
await t.eval(`(() => { const p = document.createElement('p'); p.id = 'qa-late'; p.textContent = 'Injected paragraph after translation started for dynamic test.'; document.querySelector('h2').before(p); })()`);
await new Promise((r) => setTimeout(r, 1800));
const lateOk = await t.eval(`(() => { const p = document.getElementById('qa-late'); return !!(p && p.hasAttribute('data-butea-src')); })()`);
check('动态插入的段落被自动翻译', lateOk);

// 6. 还原
await t.eval(`window.__qaSend({ type: 'toggle' })`);
await new Promise((r) => setTimeout(r, 400));
const after = await t.eval(`JSON.stringify({ hosts: document.querySelectorAll('.butea-host').length, src: document.querySelectorAll('[data-butea-src]').length, wrap: document.querySelectorAll('[data-butea-wrap]').length, hud: !!document.getElementById('butea-hud') })`);
console.log('还原后:', after);
check('还原干净', JSON.parse(after).hosts === 0 && JSON.parse(after).src === 0 && JSON.parse(after).wrap === 0);

// 7. HUD 进度：慢速返回时能看到 n/m，而不是一直"翻译中…"
await t.eval(`window.__qaGap = 120`);
await t.eval(`window.__qaSend({ type: 'toggle' })`);
await new Promise((r) => setTimeout(r, 320));
const hudProgress = await t.eval(`(document.getElementById('butea-hud')||{}).textContent || ''`);
console.log('进度 HUD:', hudProgress);
check('HUD 显示翻译进度', /翻译中\s+\d+\/\d+/.test(hudProgress) && !/¥/.test(hudProgress), hudProgress);
await t.eval(`window.__qaGap = 8; window.__qaSend({ type: 'restore' })`);

// 8. 备选接管时 HUD 要标注
await t.eval(`window.__qaUsed = 'fallback'; window.__qaNotice = '主模型失败，已切换到备选：mock-1'`);
await t.eval(`window.__qaSend({ type: 'toggle' })`);
await new Promise((r) => setTimeout(r, 700));
const hudFallback = await t.eval(`(document.getElementById('butea-hud')||{}).textContent || ''`);
const banner = await t.eval(`(() => {
  const n = document.getElementById('butea-notice');
  return n ? n.textContent : null;
})()`);
console.log('备选 HUD:', hudFallback, '| 页面横幅:', banner);
check('备选时 HUD 标注', /备选/.test(hudFallback), hudFallback);
check('不再弹页面横幅', banner === null, String(banner));
await new Promise((r) => setTimeout(r, 3200));
const hudGone = await t.eval(`!document.getElementById('butea-hud')`);
check('翻译完成后 HUD 自动退场', hudGone === true);
await t.eval(`window.__qaUsed = null; window.__qaNotice = null; window.__qaSend({ type: 'restore' })`);

// 9. 报错路径
await t.eval(`window.__qaFail = true`);
await t.eval(`window.__qaSend({ type: 'toggle' })`);
await new Promise((r) => setTimeout(r, 700));
const err = await t.eval(`(() => { const b = document.getElementById('butea-error'); return b ? b.innerText.slice(0, 80) : null; })()`);
check('失败时给出可读提示', !!err, err);
await t.eval(`window.__qaFail = false; window.__qaSend({ type: 'restore' })`);

await t.shot(process.cwd() + '/qa-page.png');
t.close();
console.log('\n' + results.filter((r) => r.ok).length + '/' + results.length + ' 通过');
