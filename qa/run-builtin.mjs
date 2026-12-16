// 内置翻译 / DeepL / 其他翻译模型：直接跑真实 background.js，chrome.*、Translator、网络打桩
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
const ev = async (e) => { const r = await send('Runtime.evaluate',{expression:e,awaitPromise:true,returnByValue:true,userGesture:true},S); if(r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0,600)); return r.result.value; };
const wait = (ms)=>new Promise(r=>setTimeout(r,ms));
const loaded = new Promise(res=>{ const h=(e)=>{ const m=JSON.parse(e.data); if(m.method==='Page.loadEventFired'&&m.sessionId===S){ ws.removeEventListener('message',h); res(); } }; ws.addEventListener('message',h); });
await send('Page.navigate',{url:'http://127.0.0.1:8787/article'},S);
await loaded; await wait(200);

// chrome.* 打桩；Translator / LanguageDetector 打桩；DeepL 请求拦截
await ev(`(() => {
  window.__settings = {};
  const mem = {};
  window.chrome = {
    storage: { local: {
      get: async (k) => (k === 'butea_settings' ? { butea_settings: window.__settings } : (k ? { [k]: mem[k] } : { ...mem })),
      set: async (o) => Object.assign(mem, o),
      remove: async (k) => { delete mem[k]; },
    }, onChanged: { addListener() {} } },
    runtime: { id: 'qa', getURL: (p) => p, onInstalled:{addListener(){}}, onStartup:{addListener(){}},
      onMessage:{addListener(){}}, onConnect:{addListener(){}}, sendMessage: async () => ({}), openOptionsPage(){} },
    commands: { onCommand: { addListener() {} } },
    tabs: { query: async () => [], sendMessage: async () => {}, create: async () => ({ id: 1 }) },
  };
  window.__packs = new Set(['en>zh']);
  window.__created = [];
  window.Translator = {
    availability: async (o) => window.__packs.has(o.sourceLanguage + '>' + o.targetLanguage) ? 'available' : 'downloadable',
    create: async (o) => {
      const k = o.sourceLanguage + '>' + o.targetLanguage;
      if (!window.__packs.has(k)) throw new DOMException('user gesture required', 'NotAllowedError');
      window.__created.push(k);
      return { translate: async (t) => '内置译文。 ' + t.slice(0, 12) + '，  完' };
    },
  };
  window.LanguageDetector = {
    availability: async () => 'available',
    create: async () => ({ detect: async (t) => [{
      detectedLanguage: /[\\u3040-\\u30ff]/.test(t) ? 'ja' : /[\\u4e00-\\u9fff]/.test(t) ? 'zh' : 'en', confidence: 0.99 }] }),
  };
  window.__fetched = [];
  window.__deepl = { status: 200 };
  const realFetch = window.fetch.bind(window);
  window.fetch = async (url, opt) => {
    url = typeof url === 'string' ? url : url.url;
    window.__fetched.push({ url, auth: (opt && opt.headers && opt.headers.Authorization) || '', body: (opt && opt.body) || '' });
    if (/deepl\\.com/.test(url)) {
      if (window.__deepl.status !== 200) return new Response('{"message":"x"}', { status: window.__deepl.status });
      const j = JSON.parse(opt.body);
      return new Response(JSON.stringify({ translations: j.text.map((t) => ({ detected_source_language: 'EN', text: '[' + j.target_lang + ']' + t })) }), { status: 200 });
    }
    return realFetch(url, opt);
  };
})()`);

const src = ("Object.defineProperty(navigator,'language',{get:()=>'zh-CN',configurable:true});\n" + fs.readFileSync(process.cwd() + '/../extension/i18n.js', 'utf8') + '\n' + fs.readFileSync(process.cwd() + '/../extension/background.js', 'utf8'));
await ev(src + '\nwindow.__bg = { runSession, runSelection, explainError, usableProfile, priceFor };');

const results=[]; const check=(n,ok,d)=>{ results.push({n,ok}); console.log((ok?'PASS ':'FAIL ')+n+(d?'  → '+d:'')); };

const BASE = { targetLang: '简体中文', mode: 'bilingual', fallbackEnabled: false };
const BUILTIN = Object.assign({}, BASE, { provider: 'chrome-builtin', apiKey: '', model: 'chrome', baseUrl: '' });

const session = (settings, texts) => ev(`(async () => {
  window.__settings = ${JSON.stringify(settings)};
  window.__fetched = [];
  const msgs = [];
  const port = { postMessage: (m) => msgs.push(m), onMessage: { addListener() {} }, onDisconnect: { addListener() {} }, disconnect() {} };
  let error = null, explained = '';
  try {
    await window.__bg.runSession(port, { texts: ${JSON.stringify(texts)} }, { cancelled: false, signal: undefined });
  } catch (e) { error = String(e && e.message || e); explained = window.__bg.explainError(e); }
  return JSON.stringify({ msgs, error, explained, fetched: window.__fetched });
})()`).then(JSON.parse);

const selection = (settings, text) => ev(`(async () => {
  window.__settings = ${JSON.stringify(settings)};
  window.__fetched = [];
  const msgs = [];
  const port = { postMessage: (m) => msgs.push(m), onMessage: { addListener() {} }, onDisconnect: { addListener() {} }, disconnect() {} };
  let error = null;
  try {
    await window.__bg.runSelection(port, { text: ${JSON.stringify(text)} }, { cancelled: () => false, signal: undefined });
  } catch (e) { error = String(e && e.message || e); }
  return JSON.stringify({ msgs, error, fetched: window.__fetched });
})()`).then(JSON.parse);

const finals = (r) => r.msgs.filter((m) => m.type === 'seg' && m.final);
const skips = (r) => r.msgs.filter((m) => m.type === 'skip');
const tag = Date.now().toString(36);
const EN = (n) => `${tag} paragraph ${n}: every translation is a small act of transportation across a border.`;
const JA = `${tag} これは日本語の長い段落です。翻訳というのは、ある言語から別の言語へ意味を運ぶ小さな旅のようなものだと言われています。`;
const ZH = `${tag} 这一段本来就是简体中文，不需要再翻译一遍，应该原样留在页面上不动它。`;

// A. 内置：英文翻、中文跳过、不联网、不花钱
let r = await session(BUILTIN, [EN(1), EN(2), ZH, EN(3)]);
let done = r.msgs.find((m) => m.type === 'done');
console.log('A.', r.msgs.map((m) => m.type + (m.index !== undefined ? '@' + m.index : '')).join(','));
check('内置：没有报错', r.error === null, r.error);
check('内置：三段英文都有译文', finals(r).length === 3, finals(r).length + ' 段');
check('内置：已经是中文的段落被跳过', skips(r).length === 1 && skips(r)[0].index === 2);
check('内置：没有发任何网络请求', r.fetched.length === 0, r.fetched.length + ' 次');
check('内置：费用为 0', done && done.stats.cost === 0, done && String(done.stats.cost));
check('内置：句号后的多余空格被去掉', finals(r).every((s) => !/[。，] /.test(s.text)), finals(r)[0] && finals(r)[0].text);

// B. 没有语言包：整体报"需要下载"，并且后台不去尝试下载
r = await session(BUILTIN, [JA, JA + ' 二']);
check('缺语言包：报 NEED_PACK', r.error === 'NEED_PACK', r.error);
check('缺语言包：提示里说明去哪里下载', /语言包/.test(r.explained) && /翻译本页/.test(r.explained), r.explained);
const created = JSON.parse(await ev('JSON.stringify(window.__created)'));
check('缺语言包：后台没有尝试创建未下载的翻译器', !created.includes('ja>zh'), created.join());

// C. 混合语言：能翻的翻，翻不了的那段跳过，不整体失败
r = await session(BUILTIN, [EN(4), JA + ' 三', EN(5)]);
check('混合：不报错', r.error === null, r.error);
check('混合：英文两段有译文，日文一段跳过', finals(r).length === 2 && skips(r).length === 1 && skips(r)[0].index === 1);

// D. 内置翻不了时备选接管
r = await session(Object.assign({}, BUILTIN, { fallbackEnabled: true, fallbackProvider: 'openai', fallbackApiKey: 'k', fallbackModel: 'mock-1', fallbackBaseUrl: 'http://127.0.0.1:8787/v1' }), [JA + ' 四', JA + ' 五']);
done = r.msgs.find((m) => m.type === 'done');
check('备选：内置缺语言包时由备选翻完', r.error === null && finals(r).length === 2 && done && done.used === 'fallback', r.error || (done && done.used));

// E. 划词
r = await selection(BUILTIN, EN(6));
done = r.msgs.find((m) => m.type === 'done');
check('划词：内置给出译文', r.error === null && r.msgs.some((m) => m.type === 'delta' && /内置译文/.test(m.text)), r.error);
check('划词：卡片显示引擎名，费用为 0', done && done.label === 'Chrome 内置翻译' && done.cost === 0, done && done.label);

// F. DeepL：免费 Key 走 api-free，付费 Key 走 api；语言代码、鉴权头、计费
const DEEPL = Object.assign({}, BASE, { provider: 'deepl', apiKey: 'abc:fx', model: 'deepl', baseUrl: 'https://api.deepl.com' });
r = await session(DEEPL, [EN(7), EN(8), EN(9)]);
done = r.msgs.find((m) => m.type === 'done');
let call = r.fetched.find((f) => /deepl/.test(f.url)) || {};
check('DeepL：三段都有译文', r.error === null && finals(r).length === 3, r.error);
check('DeepL：免费 Key 用 api-free 域名', call.url === 'https://api-free.deepl.com/v2/translate', call.url);
check('DeepL：鉴权头格式正确', call.auth === 'DeepL-Auth-Key abc:fx', call.auth);
check('DeepL：简体中文的目标代码是 ZH-HANS', JSON.parse(call.body || '{}').target_lang === 'ZH-HANS', call.body && call.body.slice(0, 80));
check('DeepL：一次请求带多段', r.fetched.filter((f) => /deepl/.test(f.url)).length === 1);
check('DeepL：免费 Key 费用为 0', done && done.stats.cost === 0, done && String(done.stats.cost));

r = await session(Object.assign({}, DEEPL, { apiKey: 'pro-key', targetLang: '繁體中文' }), [EN(10)]);
done = r.msgs.find((m) => m.type === 'done');
call = r.fetched.find((f) => /deepl/.test(f.url)) || {};
check('DeepL：付费 Key 用 api 域名、按字符计费', call.url === 'https://api.deepl.com/v2/translate' && done && done.stats.cost > 0, call.url);
check('DeepL：繁体中文的目标代码是 ZH-HANT', JSON.parse(call.body || '{}').target_lang === 'ZH-HANT');

await ev('window.__deepl.status = 456; 1');
r = await session(DEEPL, [EN(11)]);
check('DeepL：额度用完有明确提示', /456/.test(r.explained) && /额度/.test(r.explained), r.explained);
await ev('window.__deepl.status = 403; 1');
r = await session(DEEPL, [EN(12)]);
check('DeepL：Key 无效有明确提示', /403/.test(r.explained) && /Key/.test(r.explained), r.explained);
await ev('window.__deepl.status = 200; 1');

r = await selection(DEEPL, EN(13));
check('DeepL：划词可用', r.error === null && r.msgs.some((m) => m.type === 'delta' && /^\[ZH-HANS\]/.test(m.text)), r.error);

// G. 其他翻译模型（兼容接口）：逐段、简单提示词、带 Key、计费
const HY = Object.assign({}, BASE, { provider: 'mt-custom', apiKey: 'or-key', model: 'tencent/hy-mt2-7b', baseUrl: 'http://127.0.0.1:8787/v1' });
r = await session(HY, [EN(14), EN(15)]);
done = r.msgs.find((m) => m.type === 'done');
call = r.fetched.find((f) => /chat\/completions/.test(f.url)) || {};
check('其他翻译模型：两段都有译文', r.error === null && finals(r).length === 2, r.error);
check('其他翻译模型：请求带上了 Key', call.auth === 'Bearer or-key', call.auth);
check('其他翻译模型：逐段请求而不是打包成 JSONL', r.fetched.length === 2 && !/1\|/.test(JSON.parse(call.body).messages.slice(-1)[0].content));
check('其他翻译模型：按价格计费', done && done.stats.cost > 0, done && String(done.stats.cost));
const label = await ev(`window.__bg.priceFor(${JSON.stringify(HY)}).label`);
check('其他翻译模型：显示模型名', label === 'hy-mt2-7b', label);

// H. 浏览器没有内置翻译时，内置引擎视为未配置
await ev('delete window.Translator; 1');
r = await session(BUILTIN, [EN(16)]);
check('不支持的浏览器：内置引擎不可用', r.error === 'NO_KEY', r.error);

console.log('\n' + results.filter(r=>r.ok).length + '/' + results.length + ' 通过');
try{ ws.close(); }catch{}
process.exit(results.every(r=>r.ok) ? 0 : 1);
