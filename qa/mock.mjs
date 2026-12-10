// 本地假模型：OpenAI 兼容 SSE。整页翻译走 JSONL，划词走纯文本。
import http from 'node:http';
import fs from 'node:fs';

const LOG = process.cwd() + '/requests.jsonl';
let n = 0;

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>The Quiet Engine</title>
<style>body{font:17px/1.75 Georgia,serif;max-width:680px;margin:60px auto;padding:0 24px;color:#1a1a1a}
h1{font-size:34px}pre{background:#f4f4f4;padding:12px;overflow:auto}nav a{margin-right:12px}
footer{color:#888;margin-top:40px}</style></head><body>
<nav><a href="/">Home</a><a href="/about">About</a></nav>
<h1>The quiet engine</h1>
<p>Every translation is a small act of transportation. The meaning has to be lifted out of one language and set down in another without breaking the glass.</p>
<p>This paragraph exists to check batching. It is long enough to matter but short enough to be a single unit of work for the translator.</p>
<h2>Why caching matters</h2>
<p>If the same paragraph is translated twice, the second time should cost nothing at all. That is the whole point of the cache.</p>
<ul><li>A list item with <em>inline emphasis</em> inside it.</li><li>Another item, slightly longer, to see how lists are handled.</li></ul>
<blockquote>A quotation sits here. It should keep its own styling rather than inherit the paragraph look.</blockquote>
<pre><code>const x = 1; // 这段代码不应该被翻译</code></pre>
<p>Inline <code>code()</code> and a <a href="https://example.com">link</a> should survive the round trip intact.</p>
<p>最后一个段落，用来检查中英混排时会不会被跳过。</p>
<footer>Footer text should probably be skipped by the extractor.</footer>
<script>
  // 动态插入：翻译开始 1.5 秒后再加一段，检验观察器
  setTimeout(() => {
    const p = document.createElement('p');
    p.textContent = 'This paragraph was injected after the translation started, to test dynamic content.';
    p.id = 'late';
    document.querySelector('h2').before(p);
  }, 1500);
</script></body></html>`;

function sse(res, chunks, delay = 12) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  });
  let i = 0;
  const tick = () => {
    if (i >= chunks.length) {
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: chunks[i++] } }] }) + '\n\n');
    setTimeout(tick, delay);
  };
  tick();
}


const DIVPAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>div layout</title>
<style>body{font:17px/1.7 system-ui;max-width:700px;margin:40px auto}.card{padding:12px;border:1px solid #eee;margin:10px 0}</style></head><body>
<div class="card"><div class="title">Div-only layout test</div><div class="body-text">This sentence lives directly inside a div, which many modern sites use instead of paragraphs.</div></div>
<div class="card"><div class="body-text">Another div block with real prose that a reader would absolutely want translated.</div><span class="meta">by someone</span></div>
${'<p>' + 'This is a very long paragraph. '.repeat(180) + '</p>'}
</body></html>`;

const BIGPAGE = (() => {
  let h = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>big</title></head><body>';
  for (let i = 0; i < 300; i++) h += `<p>Paragraph number ${i} with enough english prose to be a real translation unit.</p>`;
  for (let i = 0; i < 300; i++) h += `<div class="row"><div class="cell">Div block number ${i} carrying prose that lives directly in a div.</div></div>`;
  return h + '</body></html>';
})();

// 接近真实站点的长页面：大量嵌套 div、行内 span、列表；用来量 collectLoose 的扫描成本
const HEAVYPAGE = (() => {
  let h = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>heavy</title></head><body><article><h1>Heavy long read</h1>';
  for (let i = 0; i < 400; i++) {
    h += `<section class="post"><h2>Section ${i}</h2>`;
    for (let k = 0; k < 3; k++) {
      h += `<div class="para"><div class="inner"><span class="lead">Point ${k}:</span> `;
      for (let s = 0; s < 8; s++) h += `<span>word${s} </span>`;
      h += `this sentence lives inside nested divs and spans so the loose collector has to walk it.</div></div>`;
    }
    h += `<ul><li>Item one for section ${i}</li><li>Item two for section ${i}</li></ul></section>`;
  }
  return h + '</article></body></html>';
})();


const TABLEPAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>table</title>
<style>
 body{font:16px/1.6 system-ui;margin:40px;max-width:860px}
 table{border-collapse:collapse;width:100%;}
 th,td{border:1px solid #ddd;padding:8px 10px;text-align:left;vertical-align:top}
 th{background:#f6f6f6}
 .note{margin-top:20px;color:#555}
</style></head><body>
<h1>Quarterly results by region</h1>
<table>
  <caption>Revenue in millions of dollars</caption>
  <thead><tr><th>Region</th><th>Revenue</th><th>Notes</th></tr></thead>
  <tbody>
    <tr><td>North America</td><td>Twelve million dollars</td><td>Growth driven by enterprise accounts</td></tr>
    <tr><td>Europe, Middle East and Africa</td><td>Eight million dollars</td><td>Flat quarter over quarter</td></tr>
    <tr><td>Asia Pacific</td><td>Five million dollars</td><td>New markets opened in two countries</td></tr>
  </tbody>
  <tfoot><tr><td>Total</td><td>Twenty five million dollars</td><td>Reported in constant currency</td></tr></tfoot>
</table>
<p class="note">The table above should keep its alignment after translation, both in bilingual and translation-only mode.</p>
</body></html>`;


const CHUNKSPAGE = (() => {
  let body = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>chunks</title></head><body><p>';
  for (let i = 1; i <= 120; i++) {
    body += 'Sentence number ' + String(i).padStart(3, '0') + ' carries enough words to matter here. ';
  }
  return body + '</p></body></html>';
})();


const DARKPAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>dark</title>
<style>html,body{background:#111318;color:#e6e8ee;font:17px/1.7 system-ui;margin:0;padding:48px;max-width:680px}
a{color:#8ab4ff}</style></head><body>
<h1>Dark theme article</h1>
<p>Translation text has to stay readable on a dark page, not only when the operating system is dark.</p>
<p>This paragraph exists so the extraction has more than one block to work with.</p>
</body></html>`;

const LONGTWEET = (() => {
  let t = 'Long tweet test. ';
  for (let i = 1; i <= 60; i++) t += 'Sentence number ' + String(i).padStart(3, '0') + ' keeps this tweet very long. ';
  return t;
})();

const XPAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>x</title></head><body>
<article><div data-testid="tweetText">${LONGTWEET}</div></article>
</body></html>`;


const EDITORPAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>editor</title>
<style>body{background:#1b1c20;color:#e8e8ee;font:16px/1.7 ui-monospace,monospace;margin:0;padding:40px}
.cm-editor{margin-top:20px}.cm-line{padding:2px 0}</style></head><body>
<div class="cm-editor"><div class="cm-scroller"><div class="cm-content" contenteditable="true" spellcheck="false">
<div class="cm-line">Every translation is a small act of transportation.</div>
<div class="cm-line">The meaning has to be lifted out of one language.</div>
<div class="cm-line">SilverBullet renders pages inside CodeMirror.</div>
</div></div></div>
</body></html>`;


const XARTICLE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>X article</title>
<style>body{background:#000;color:#e7e9ea;font:16px/1.6 system-ui;margin:0;padding:24px;display:flex;gap:24px}
nav{width:200px}nav a{display:block;color:#e7e9ea;text-decoration:none;padding:8px 0}
.compose{border:1px solid #333;border-radius:12px;padding:8px;margin-top:16px;color:#71767b}
main{max-width:640px}h1{font-size:30px;line-height:1.25}
.prose{font-size:17px;line-height:1.65;margin:18px 0}</style></head><body>
<nav><a href="/home">Home</a><a href="/explore">Explore</a>
  <div class="compose" contenteditable="true">What is happening?!</div>
</nav>
<main><article>
  <h1>How to fix your entire life in 1 day</h1>
  <div class="prose">If you're anything like me, you think new years resolutions are stupid, and here is why: most people go about changing their lives in a completely wrong way.</div>
  <div class="prose"><span>They create these resolutions because everyone else does, but they do not meet the requirements for true change, which requires a deeper understanding.</span></div>
  <div class="prose"><div><span>If you are one of these people, then this is for you: you need to be a bit harsh with yourself, and much more honest about what you actually want.</span></div></div>
</article></main>
</body></html>`;

const server = http.createServer((req, res) => {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-headers', '*');
  res.setHeader('access-control-allow-methods', 'GET,POST,OPTIONS');
  if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
  const path = new URL(req.url, 'http://127.0.0.1').pathname;
  if (path === '/x-article') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(XARTICLE);
  }
  if (path === '/editor') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(EDITORPAGE);
  }
  if (path === '/v1/models') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ data: [{ id: 'hy-mt3-30b-a3b' }, { id: 'qwen3:8b' }] }));
  }
  if (path === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ status: 'ok' }));
  }
  // 超时用例：接住请求但不回任何数据，等客户端自己放弃
  if (path.startsWith('/hang') && req.method === 'POST') {
    return;
  }
  if (path === '/dark') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(DARKPAGE);
  }
  if (path === '/x') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(XPAGE);
  }
  if (path === '/chunks') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(CHUNKSPAGE);
  }
  if (path === '/table') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(TABLEPAGE);
  }
  if (path === '/big') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(BIGPAGE);
  }
  if (path === '/heavy') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(HEAVYPAGE);
  }
  if (path === '/divs') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(DIVPAGE);
  }
  if (path === '/' || path === '/article') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(PAGE);
  }
  if (path === '/v1/chat/completions' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const j = JSON.parse(body);
      const user = j.messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
      fs.appendFileSync(LOG, JSON.stringify({ t: Date.now(), n: ++n, model: j.model, user }) + '\n');
      const pairs = [...user.matchAll(/^(\d+)\|(.*)$/gm)];
      if (pairs.length) {
        // 模拟"模型分块输出 JSONL"
        const lines = pairs.map((m) => JSON.stringify({ i: Number(m[1]), t: '【译】' + m[2] }));
        const payload = lines.join('\n') + '\n';
        const chunks = [];
        for (let k = 0; k < payload.length; k += 24) chunks.push(payload.slice(k, k + 24));
        return sse(res, chunks);
      }
      // 本地逐段翻译偶发空结果：让这一句失败，其余照常
      if (user.includes('EMPTY_ME')) return sse(res, []);
      const text = '【译】' + user.replace(/\s+/g, ' ').trim();
      return sse(res, [...text]);
    });
    return;
  }
  res.writeHead(404).end('not found');
});

server.listen(8787, '127.0.0.1', () => console.log('mock on 8787'));
