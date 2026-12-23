// 四种引擎的界面：设置页卡片切换、语言包下载、各服务的 Key 分开记；弹窗的内置引擎状态与下载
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

const STUB = (settings, extra) => `Object.defineProperty(navigator,'language',{get:()=>'zh-CN',configurable:true});(() => {
  const mem = { butea_settings: ${JSON.stringify(settings)} };
  window.__store = mem;
  window.__sent = [];
  window.chrome = {
    storage: { local: {
      get: async (k) => {
        if (!k) return { ...mem };
        if (Array.isArray(k)) { const o = {}; k.forEach((x) => { o[x] = mem[x]; }); return o; }
        return { [k]: mem[k] };
      },
      set: async (o) => { Object.assign(mem, o); },
      remove: async (k) => { delete mem[k]; },
    }, session: { set: async () => {} }, onChanged: { addListener() {} } },
    runtime: { id: 'qa', getURL: (x) => x, getManifest: () => ({ version: '0.0.0' }), sendMessage: async () => ({}), onMessage: { addListener() {} }, openOptionsPage() { window.__opened = true; } },
    tabs: { query: async () => [{ id: 7, url: 'https://example.com/a' }], create: async () => ({}),
      sendMessage: async (id, m) => {
        window.__sent.push(m.type);
        if (m.type === 'sample') return { text: 'これは日本語のページです。翻訳というのは意味を運ぶ小さな旅のようなものです。', lang: 'ja' };
        if (m.type === 'toggle') return { supported: true, active: true, mode: 'bilingual', count: 3, progress: 0 };
        return { supported: true, active: false, mode: 'bilingual', count: 0, progress: 0 };
      } },
  };
  ${extra}
})();`;
const TRANSLATOR = `
  window.__packs = new Set(['en>zh']);
  window.__downloads = [];
  window.Translator = {
    availability: async (o) => window.__packs.has(o.sourceLanguage + '>' + o.targetLanguage) ? 'available' : 'downloadable',
    create: async (o) => {
      const k = o.sourceLanguage + '>' + o.targetLanguage;
      if (!window.__packs.has(k)) {
        window.__downloads.push(k);
        const m = new EventTarget();
        if (o.monitor) o.monitor(m);
        for (const loaded of [0.3, 0.7, 1]) { await new Promise((r) => setTimeout(r, 120)); const e = new Event('downloadprogress'); e.loaded = loaded; m.dispatchEvent(e); }
        window.__packs.add(k);
      }
      return { translate: async (t) => t };
    },
  };
  window.LanguageDetector = { availability: async () => 'available', create: async () => ({ detect: async () => [{ detectedLanguage: 'ja', confidence: 0.99 }] }) };`;

const BUILTIN = { provider: 'chrome-builtin', apiKey: '', model: 'chrome', baseUrl: '', targetLang: '简体中文', mode: 'bilingual', autoTranslate: false, selectionEnabled: true, siteAuto: {} };
const results=[]; const check=(n,ok,d)=>{ results.push({n,ok}); console.log((ok?'PASS ':'FAIL ')+n+(d?'  → '+d:'')); };
const open = async (page, settings, extra) => {
  const { identifier } = await send('Page.addScriptToEvaluateOnNewDocument', { source: STUB(settings, extra) }, S);
  const loaded = new Promise(res=>{ const h=(e)=>{ const m=JSON.parse(e.data); if(m.method==='Page.loadEventFired'&&m.sessionId===S){ ws.removeEventListener('message',h); res(); } }; ws.addEventListener('message',h); });
  await send('Page.navigate',{url:'file://' + process.cwd() + '/../extension/' + page},S);
  await loaded; await wait(600);
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier }, S);
};
const shot = async (name) => { const s = await send('Page.captureScreenshot',{format:'png'},S); fs.writeFileSync(process.cwd() + '/' + name, Buffer.from(s.data,'base64')); };
const q = (sel, prop) => ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e ? e.${prop} : null; })()`);
const click = (sel) => ev(`document.querySelector(${JSON.stringify(sel)}).click(); 1`);
const type = (sel, v) => ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); e.value = ${JSON.stringify(v)}; e.dispatchEvent(new Event('input', {bubbles:true})); })()`);
const stored = async () => JSON.parse(await ev('JSON.stringify(window.__store.butea_settings)'));

/* ---------- 设置页 ---------- */
await open('options.html', BUILTIN, TRANSLATOR);
const cards = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll('#pathCards [data-path]')].map((c) => c.dataset.path + (c.classList.contains('on') ? '*' : '')))`));
check('四张卡片按顺序排列，内置被选中', cards.join() === 'builtin*,mt,llm,local', cards.join());
check('内置：不显示 Key 输入框', await q('#keyBlock', 'hidden') === true);
check('内置：已有语言包显示就绪', /已就绪/.test(await q('#packStatus', 'textContent')), await q('#packStatus', 'textContent'));
await shot('qa-engines-builtin.png');

await ev(`(() => { const s = document.querySelector('#packSrc'); s.value = '日本語'; s.dispatchEvent(new Event('change', {bubbles:true})); })()`);
await wait(150);
check('内置：换成没下载的语言显示未下载、可点下载', /还没有下载/.test(await q('#packStatus', 'textContent')) && await q('#packBtn', 'disabled') === false, await q('#packStatus', 'textContent'));
await click('#packBtn'); await wait(200);
const mid = await q('#packStatus', 'textContent');
await wait(500);
check('内置：下载时显示进度，完成后就绪', /%/.test(mid) && /已就绪/.test(await q('#packStatus', 'textContent')), mid + ' → ' + await q('#packStatus', 'textContent'));

await click('#saveBtn'); await wait(300);
check('内置：保存并测试通过', /✓/.test(await q('#testStatus', 'textContent')), await q('#testStatus', 'textContent'));

await click('#pathCards [data-path="mt"]'); await wait(150);
check('专用翻译模型：默认 Qwen-MT，出现 Key 输入框', await q('#provider', 'value') === 'qwen-mt-cn' && await q('#keyBlock', 'hidden') === false && /Qwen-MT/.test(await q('#mtNote', 'textContent')));
await type('#apiKey', 'qwen-key');
await click('#mtCards [data-provider="deepl"]'); await wait(150);
check('切到 DeepL：Key 输入框清空，不沿用上一家的 Key', await q('#apiKey', 'value') === '' && await q('#provider', 'value') === 'deepl' && /DeepL/.test(await q('#mtNote', 'textContent')), await q('#apiKey', 'value'));
await type('#apiKey', 'deepl-key:fx');
check('专用翻译模型：不再提供 Hy-MT 预设', await ev(`!document.querySelector('#mtCards [data-provider="hy-mt"]') && !document.querySelector('#fallbackProvider option[value="hy-mt"]')`));
await click('#mtCards [data-provider="mt-custom"]'); await wait(150);
check('其他：显示空的接口地址和模型名', await q('#endpointBlock', 'hidden') === false && await q('#epUrl', 'value') === '' && await q('#epModel', 'value') === '', await q('#epUrl', 'value'));
await type('#epUrl', 'https://openrouter.ai/api/v1'); await type('#epModel', 'tencent/hy-mt2-7b'); await wait(700);
check('其他：填入地址和模型名后保存', (await stored()).model === 'tencent/hy-mt2-7b' && (await stored()).provider === 'mt-custom' && /openrouter/.test((await stored()).baseUrl), (await stored()).model);
await shot('qa-engines-mt.png');
await click('#mtCards [data-provider="qwen-mt-cn"]'); await wait(150);
check('切回 Qwen-MT：之前填的 Key 还在', await q('#apiKey', 'value') === 'qwen-key', await q('#apiKey', 'value'));
await click('#mtCards [data-provider="deepl"]'); await wait(700);
let st = await stored();
check('各服务的 Key 分开保存', st.apiKey === 'deepl-key:fx' && st.keys && st.keys['qwen-mt'] === 'qwen-key' && st.keys.deepl === 'deepl-key:fx', JSON.stringify(st.keys));

await click('#pathCards [data-path="llm"]'); await wait(150);
await click('#providerCards [data-provider="custom"]'); await wait(150);
check('通用大模型：自定义显示空的接口地址和模型名', await q('#endpointBlock', 'hidden') === false && await q('#epUrl', 'value') === '' && await q('#keyLink', 'hidden') === true);

await click('#pathCards [data-path="local"]'); await wait(300);
check('本地：默认翻译专用模型，没有 Key 输入框', await q('#provider', 'value') === 'local-hy' && await q('#keyBlock', 'hidden') === true);
await click('#localPorts [data-url="http://localhost:1234/v1"]'); await wait(200);
check('本地：点常用端口填入地址', await q('#baseUrl', 'value') === 'http://localhost:1234/v1');
await click('#localKind [data-provider="ollama"]'); await wait(200);
check('本地：切模型类型不改地址', await q('#provider', 'value') === 'ollama' && await q('#baseUrl', 'value') === 'http://localhost:1234/v1');
check('本地：页面正文不再要求先装 Ollama', !/安装 Ollama/.test(await ev('document.querySelector("#pathLocal").innerText')));
await shot('qa-engines-local.png');

await click('#pathCards [data-path="builtin"]'); await wait(700);
st = await stored();
check('切回内置：主 Key 置空但各家 Key 保留', st.provider === 'chrome-builtin' && st.apiKey === '' && st.keys.deepl === 'deepl-key:fx');

await click('#pathCards [data-path="local"]'); await wait(300);
check('切回本地：保留上次的地址和模型类型', await q('#provider', 'value') === 'ollama' && await q('#baseUrl', 'value') === 'http://localhost:1234/v1', await q('#provider', 'value') + ' @ ' + await q('#baseUrl', 'value'));

await type('#localUrl', 'http://127.0.0.1:8081/v1');
await ev(`(() => { const m = document.querySelector('#model'); m.value = 'hy-mt3-30b-a3b'; m.dispatchEvent(new Event('change', {bubbles:true})); })()`);
await click('#localKind [data-provider="local-hy"]'); await wait(200);
await click('#pathCards [data-path="mt"]'); await wait(200);
await click('#mtCards [data-provider="qwen-mt-cn"]'); await wait(700);
const savedAfterSwitch = await stored();
await open('options.html', savedAfterSwitch, TRANSLATOR);
await click('#pathCards [data-path="local"]'); await wait(300);
check('重载后切回本地：地址、模型、类型都不漂移',
  await q('#provider', 'value') === 'local-hy' && await q('#baseUrl', 'value') === 'http://127.0.0.1:8081/v1' && await q('#model', 'value') === 'hy-mt3-30b-a3b' && await q('#localUrl', 'value') === 'http://127.0.0.1:8081/v1',
  await q('#provider', 'value') + ' / ' + await q('#baseUrl', 'value') + ' / ' + await q('#model', 'value'));

await click('#pathCards [data-path="mt"]'); await wait(150);
await click('#mtCards [data-provider="mt-custom"]'); await wait(150);
check('重载后切回其他翻译模型：保留自定义地址和模型名',
  await q('#epUrl', 'value') === 'https://openrouter.ai/api/v1' && await q('#epModel', 'value') === 'tencent/hy-mt2-7b',
  await q('#epUrl', 'value') + ' / ' + await q('#epModel', 'value'));

/* ---------- 设置页：浏览器不支持内置翻译 ---------- */
await open('options.html', BUILTIN, 'window.Translator = undefined;');
check('不支持的浏览器：说明原因，不显示下载区', await q('#builtinMissing', 'hidden') === false && await q('#builtinPack', 'hidden') === true);

/* ---------- 弹窗 ---------- */
await open('popup.html', BUILTIN, TRANSLATOR);
check('弹窗：内置引擎视为已就绪', await q('#setupCard', 'hidden') === true && await q('#mainAction', 'hidden') === false);
check('弹窗：显示引擎名和升级提示', /Chrome 内置翻译/.test(await q('#providerLabel', 'textContent')) && await q('#upgradeHint', 'hidden') === false, await q('#providerLabel', 'textContent'));
await shot('qa-engines-popup.png');
await click('#toggleBtn'); await wait(200);
const label = await q('#toggleLabel', 'textContent');
await shot('qa-engines-popup-download.png');
await wait(700);
const dl = JSON.parse(await ev('JSON.stringify(window.__downloads)'));
const sent = JSON.parse(await ev('JSON.stringify(window.__sent)'));
check('弹窗：缺语言包时先下载并显示进度', /下载语言包/.test(label) && dl.join() === 'ja>zh', label + ' / ' + dl.join());
check('弹窗：下载完自动开始翻译', sent.includes('toggle') && sent.indexOf('sample') < sent.indexOf('toggle'), sent.join());

await open('popup.html', BUILTIN, 'window.Translator = undefined;');
check('弹窗：浏览器不支持时回到"去设置"', await q('#setupCard', 'hidden') === false);

await open('popup.html', Object.assign({}, BUILTIN, { provider: 'deepl', apiKey: 'k', model: 'deepl' }), TRANSLATOR);
check('弹窗：用其他引擎时不显示升级提示', await q('#upgradeHint', 'hidden') === true && /DeepL/.test(await q('#providerLabel', 'textContent')));

console.log('\n' + results.filter(r=>r.ok).length + '/' + results.length + ' 通过');
try{ ws.close(); }catch{}
process.exit(results.every(r=>r.ok) ? 0 : 1);
