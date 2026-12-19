// Chrome Web Store listing images.
//
//   node store/make-shots.mjs            # everything
//   node store/make-shots.mjs en promo   # only some of: en zh promo
//
// The UI in every image is the extension's own code (content.js, popup.html, options.html,
// pdf-reader.html) running in headless Chrome, the same way the qa/ scripts run it: chrome.* is
// replaced by shots-src/chrome-stub.js, which answers translation requests from the hand-written
// table in shots-src/content.mjs. Nothing is sent to a real translation service.
// Each capture is then placed on a 1280x800 brand canvas (caption + window frame) and saved as JPEG.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SETS, dictFor, articleHtml, pdfSourceHtml } from "./shots-src/content.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);
const EXT = path.join(ROOT, "extension");
const OUT = path.join(HERE, "screenshots");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "transleaf-shots-"));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const MANIFEST = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8"));
const STUB = fs.readFileSync(path.join(HERE, "shots-src/chrome-stub.js"), "utf8");
const CONTENT_JS = MANIFEST.content_scripts[0].js.map((f) => fs.readFileSync(path.join(EXT, f), "utf8")).join("\n;\n");

// Canvas geometry. Web pages are captured at a device scale of 1.12 so the capture is exactly as
// wide as the window frame: text is rendered at its final size, never resampled.
const VIEW_W = 1120, VIEW_H = 616, BAR_H = 40;
const WEB = { w: 1000, h: 550, s: 1.12 };

/* ---------------- local server: extension files, demo pages, captures ---------------- */
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json",
  ".wasm": "application/wasm", ".pdf": "application/pdf" };
const mem = new Map();
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const send = (body, type) => { res.writeHead(200, { "content-type": type, "cache-control": "no-store" }); res.end(body); };
  let m;
  if (mem.has(p)) return send(mem.get(p).body, mem.get(p).type);
  if ((m = p.match(/^\/page\/(\w+)\/(article|pdfsrc)$/)) && SETS[m[1]]) {
    return send(m[2] === "article" ? articleHtml(SETS[m[1]].article) : pdfSourceHtml(SETS[m[1]].pdf), MIME[".html"]);
  }
  if ((m = p.match(/^\/(ext|brand)\/(.+)$/))) {
    const base = m[1] === "ext" ? EXT : path.join(ROOT, "brand");
    const file = path.normalize(path.join(base, m[2]));
    if (file.startsWith(base) && fs.existsSync(file) && fs.statSync(file).isFile()) {
      return send(fs.readFileSync(file), MIME[path.extname(file)] || "application/octet-stream");
    }
  }
  res.writeHead(404).end("not found");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const ORIGIN = "http://127.0.0.1:" + server.address().port;
const put = (name, body, type) => { mem.set("/mem/" + name, { body, type }); return ORIGIN + "/mem/" + name; };

/* ---------------- headless Chrome over CDP (as in qa/) ---------------- */
const chrome = spawn(CHROME, ["--headless=new", "--no-sandbox", "--disable-gpu", "--no-first-run",
  "--disable-crash-reporter", "--disable-breakpad", "--hide-scrollbars", "--remote-debugging-port=0",
  `--user-data-dir=${TMP}/profile`, "--window-size=1280,800", "about:blank"],
  { stdio: ["ignore", "ignore", "pipe"] });
const cleanup = () => {
  try { chrome.kill("SIGKILL"); } catch (_) {}
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
};
process.on("exit", cleanup);

const wsUrl = await new Promise((resolve, reject) => {
  let buf = "";
  chrome.stderr.on("data", (d) => {
    buf += d;
    const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) resolve(m[1]);
  });
  setTimeout(() => reject(new Error("chrome did not start")), 20000);
});
const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let msgId = 0;
const pending = new Map();
const listeners = new Set();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const { resolve, reject } = pending.get(m.id);
    pending.delete(m.id);
    m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
  } else listeners.forEach((fn) => fn(m));
};
const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = ++msgId;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params, sessionId }));
});

// shot: values for window.__SHOT (see chrome-stub.js); omit it for pages that need no chrome.*
async function openTab({ w, h, s = 1, shot }) {
  const { targetId } = await cdp("Target.createTarget", { url: "about:blank" });
  const { sessionId: S } = await cdp("Target.attachToTarget", { targetId, flatten: true });
  const send = (m, p) => cdp(m, p, S);
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  if (shot) {
    await send("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.__SHOT = ${JSON.stringify(shot)};\n${STUB}`,
    });
  }
  const tab = {
    send,
    size: (w2, h2) => send("Emulation.setDeviceMetricsOverride", { width: w2, height: h2, deviceScaleFactor: s, mobile: false }),
    async goto(url) {
      const loaded = new Promise((res) => {
        const fn = (m) => {
          if (m.method === "Page.loadEventFired" && m.sessionId === S) { listeners.delete(fn); res(); }
        };
        listeners.add(fn);
      });
      await send("Page.navigate", { url });
      await loaded;
      await tab.eval(`document.fonts.ready.then(() => 1)`);
      await wait(250);
    },
    async eval(expression) {
      const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) throw new Error("eval: " + JSON.stringify(r.exceptionDetails).slice(0, 600));
      return r.result.value;
    },
    async until(expression, what, ms = 15000) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (await tab.eval(expression)) return;
        await wait(100);
      }
      throw new Error("timed out waiting for " + what);
    },
    mouse: (type, x, y) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 }),
    async click(x, y) { await tab.mouse("mousePressed", x, y); await tab.mouse("mouseReleased", x, y); },
    async capture(format = "png", quality) {
      const r = await send("Page.captureScreenshot", { format, quality });
      return Buffer.from(r.data, "base64");
    },
    close: () => cdp("Target.closeTarget", { targetId }),
  };
  await tab.size(w, h);
  return tab;
}

/* ---------------- real-UI captures ---------------- */
function shotConfig(set, extra = {}) {
  return Object.assign({
    navLang: set.navLang,
    version: MANIFEST.version,
    modelLabel: set.navLang.startsWith("zh") ? "Chrome 内置翻译" : "Chrome built-in",
    packs: "available",
    dict: dictFor(set),
    extBase: ORIGIN + "/ext/",
    settings: {
      provider: "chrome-builtin", apiKey: "", model: "chrome",
      baseUrl: "", targetLang: set.target, mode: "bilingual", autoTranslate: false,
      selectionEnabled: true, siteAuto: { [set.host]: true },
    },
  }, extra);
}

async function noMisses(tab, scene) {
  const misses = await tab.eval(`JSON.stringify(window.__shotMisses)`);
  if (misses !== "[]") throw new Error(scene + ": no hand-written translation for " + misses);
}

async function openArticle(key, set) {
  const tab = await openTab({ ...WEB, shot: shotConfig(set) });
  await tab.goto(`${ORIGIN}/page/${key}/article`);
  await tab.eval(CONTENT_JS);   // what the manifest's content_scripts entry would inject
  await wait(100);
  return tab;
}

// Scene 1: whole-page bilingual translation. Also returns the page status for the popup scene.
async function captureBilingual(key, set) {
  const tab = await openArticle(key, set);
  await tab.eval(`window.__shotSend({ type: "toggle" })`);
  const n = set.article.blocks.length;
  await tab.until(`document.querySelectorAll(".butea-host").length === ${n} &&
    [...document.querySelectorAll(".butea-host")].every((h) => { const t = h.shadowRoot.querySelector(".txt"); return t && t.textContent.trim(); })`,
    "page translation");
  await noMisses(tab, "bilingual");
  await tab.until(`!document.getElementById("butea-hud")`, "progress HUD to leave");
  // Demo-page layout only: nudge the article down so the window's bottom edge falls between
  // two lines of text instead of through one.
  await tab.eval(`(() => {
    const lines = [];
    const add = (node) => { const r = document.createRange(); r.selectNodeContents(node); lines.push(...r.getClientRects()); };
    document.querySelectorAll("article h1, article h2, article p").forEach(add);
    document.querySelectorAll(".butea-host").forEach((h) => add(h.shadowRoot.querySelector(".txt")));
    const cut = lines.find((r) => r.top < innerHeight - 1 && r.bottom > innerHeight - 6);
    if (cut) document.querySelector("main").style.paddingTop = (30 + innerHeight - cut.top + 8) + "px";
  })()`);
  await wait(200);
  const status = JSON.parse(await tab.eval(`window.__shotSend({ type: "status" }).then(JSON.stringify)`));
  const png = await tab.capture();
  await tab.close();
  return { png, status };
}

// Scene 2: drag-select a sentence, click the leaf pill, wait for the card.
async function captureSelection(key, set) {
  const tab = await openArticle(key, set);
  const text = set.article.selection[0];
  const box = JSON.parse(await tab.eval(`(() => {
    const text = ${JSON.stringify(text)};
    const p = [...document.querySelectorAll("article p")].find((x) => x.textContent.includes(text));
    // Start the view at the top of a block, so nothing is cut in half under the window bar, and
    // far enough down that the card has room to open below the selection (content.js needs 230px).
    for (const el of document.querySelectorAll("article > *")) {
      window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 30);
      if (p.getBoundingClientRect().bottom + 240 <= innerHeight) break;
    }
    const i = p.firstChild.textContent.indexOf(text);
    const r = document.createRange();
    r.setStart(p.firstChild, i); r.setEnd(p.firstChild, i + text.length);
    const rects = [...r.getClientRects()];
    const a = rects[0], b = rects[rects.length - 1];
    return JSON.stringify({ x1: a.left + 1, y1: a.top + a.height / 2, x2: b.right - 1, y2: b.top + b.height / 2 });
  })()`));
  await wait(200);
  await tab.mouse("mousePressed", box.x1, box.y1);
  await tab.mouse("mouseMoved", (box.x1 + box.x2) / 2, box.y2);
  await tab.mouse("mouseMoved", box.x2, box.y2);
  await tab.mouse("mouseReleased", box.x2, box.y2);
  const ui = `document.querySelector('[data-butea-ui="selection"]')`;
  await tab.until(`!!(${ui} && ${ui}.shadowRoot.querySelector(".pill"))`, "selection pill");
  const selected = await tab.eval(`getSelection().toString().trim()`);
  if (selected !== text) throw new Error("selection: selected " + JSON.stringify(selected));
  const pill = JSON.parse(await tab.eval(`(() => { const r = ${ui}.shadowRoot.querySelector(".pill").getBoundingClientRect();
    return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2 }); })()`));
  await tab.click(pill.x, pill.y);
  await tab.until(`(() => { const c = ${ui} && ${ui}.shadowRoot.querySelector(".card");
    return !!(c && c.querySelector(".srcmodel").textContent); })()`, "selection card");
  await noMisses(tab, "selection");
  await wait(300);
  const png = await tab.capture();
  await tab.close();
  return png;
}

// Scene 3: popup.html as the toolbar popup of the translated article's tab.
async function capturePopup(set, status) {
  const tab = await openTab({ w: 340, h: 600, s: WEB.s,
    shot: shotConfig(set, { tabUrl: `https://${set.host}/`, tabStatus: status }) });
  await tab.goto(ORIGIN + "/ext/popup.html");
  await tab.until(`!document.querySelector("#toggleBtn").disabled && !document.querySelector("#siteAutoRow").hidden`, "popup");
  const h = await tab.eval(`Math.ceil(document.documentElement.getBoundingClientRect().height)`);
  await tab.size(340, h);
  await wait(200);
  const png = await tab.capture();
  await tab.close();
  return { png, w: 340 * WEB.s, h: h * WEB.s };
}

// Scene 4: options.html, top of the page (the four engines, built-in selected as on a fresh install).
async function captureSettings(set) {
  const tab = await openTab({ ...WEB, shot: shotConfig(set) });
  await tab.goto(ORIGIN + "/ext/options.html");
  await tab.until(`!!document.querySelector("#pathCards .on")`, "settings page");
  await wait(300);
  const png = await tab.capture();
  await tab.close();
  return png;
}

// Scene 5: print the demo document to a PDF, open it in pdf-reader.html through its file input.
async function capturePdf(key, set) {
  const src = await openTab({ w: 800, h: 1000 });
  await src.goto(`${ORIGIN}/page/${key}/pdfsrc`);
  const { data } = await src.send("Page.printToPDF", { preferCSSPageSize: true, printBackground: true });
  await src.close();
  const file = path.join(TMP, set.pdf.name + ".pdf");
  fs.writeFileSync(file, Buffer.from(data, "base64"));

  const tab = await openTab({ w: VIEW_W, h: VIEW_H, shot: shotConfig(set) });
  await tab.goto(ORIGIN + "/ext/pdf-reader.html");
  const { root } = await tab.send("DOM.getDocument");
  const { nodeId } = await tab.send("DOM.querySelector", { nodeId: root.nodeId, selector: "#fileInput" });
  await tab.send("DOM.setFileInputFiles", { files: [file], nodeId });
  await tab.until(`document.querySelectorAll("#blocks .block").length > 0`, "PDF text");
  await wait(500);
  const done = `(() => { const t = [...document.querySelectorAll("#blocks .trans")];
    return t.length > 0 && t.every((n) => !n.classList.contains("pending") && n.textContent.trim() && n.textContent !== "—"); })()`;
  if (!(await tab.eval(done))) {
    await tab.eval(`document.querySelector("#translateBtn").click()`).catch(() => {});
  }
  await tab.until(done, "PDF translation");
  await noMisses(tab, "pdf");
  await tab.until(`!document.querySelector("#toast").classList.contains("show")`, "toast to leave").catch(() => {});
  await wait(300);
  const png = await tab.capture();
  await tab.close();
  return png;
}

/* ---------------- composition ---------------- */
const ICON = ORIGIN + "/brand/transleaf-icon.svg";
const FONT = `-apple-system, BlinkMacSystemFont, "Helvetica Neue", "PingFang SC", "Hiragino Sans GB", sans-serif`;

function composeHtml({ caption, label, view, popup, toolbarIcon }) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  html, body { margin: 0; width: 1280px; height: 800px; overflow: hidden; background: #F3F0EA; color: #202426;
    font-family: ${FONT}; -webkit-font-smoothing: antialiased; }
  .cap { position: absolute; left: 80px; top: 0; height: 112px; display: flex; align-items: center; gap: 18px;
    font-size: 38px; font-weight: 700; letter-spacing: -.01em; }
  .cap::before { content: ""; width: 6px; height: 38px; border-radius: 3px; background: #FF5A05; }
  .brand { position: absolute; right: 80px; top: 0; height: 112px; display: flex; align-items: center; gap: 10px;
    font-size: 19px; font-weight: 650; }
  .brand img { width: 30px; height: 30px; }
  .win { position: absolute; left: 80px; top: 112px; width: ${VIEW_W}px; border-radius: 12px; overflow: hidden;
    background: #fff; box-shadow: 0 0 0 1px rgba(32,36,38,.10), 0 22px 54px rgba(32,36,38,.16), 0 4px 12px rgba(32,36,38,.06); }
  .bar { height: ${BAR_H}px; background: #E9E4DA; border-bottom: 1px solid #DAD4C8; display: flex; align-items: center; padding: 0 14px; }
  .dots { display: flex; gap: 7px; width: 200px; }
  .dots i { width: 11px; height: 11px; border-radius: 50%; background: #CFC8BB; }
  .addr { flex: 1; display: flex; justify-content: center; }
  .addr span { min-width: 380px; height: 24px; line-height: 24px; padding: 0 16px; border-radius: 12px; background: #F6F3EE;
    color: #6E6A63; font-size: 12.5px; text-align: center; }
  .tools { width: 200px; display: flex; justify-content: flex-end; }
  .tools img { width: 22px; height: 22px; border-radius: 5px; }
  .tools .on { box-shadow: 0 0 0 5px #D9D2C5; background: #D9D2C5; }
  .view { position: relative; width: ${VIEW_W}px; height: ${VIEW_H}px; overflow: hidden; }
  .view > img.page { display: block; width: ${VIEW_W}px; height: ${VIEW_H}px; }
  .popup { position: absolute; top: 6px; right: 10px; border-radius: 10px; overflow: hidden; line-height: 0;
    box-shadow: 0 0 0 1px rgba(32,36,38,.12), 0 14px 38px rgba(32,36,38,.26); }
</style></head><body>
  <div class="cap">${caption}</div>
  <div class="brand"><img src="${ICON}" alt="">Transleaf™</div>
  <div class="win">
    <div class="bar"><div class="dots"><i></i><i></i><i></i></div>
      <div class="addr"><span>${label}</span></div>
      <div class="tools">${toolbarIcon ? `<img src="${ICON}" alt=""${popup ? ' class="on"' : ""}>` : ""}</div></div>
    <div class="view"><img class="page" src="${view}" alt="">
      ${popup ? `<div class="popup"><img src="${popup.url}" width="${popup.w}" height="${popup.h}" alt=""></div>` : ""}</div>
  </div>
</body></html>`;
}

function promoHtml() {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  html, body { margin: 0; width: 440px; height: 280px; overflow: hidden; background: #F3F0EA; color: #202426;
    font-family: ${FONT}; -webkit-font-smoothing: antialiased; }
  .box { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; }
  .row { display: flex; align-items: center; gap: 18px; }
  .row img { width: 84px; height: 84px; }
  .name { font-size: 50px; font-weight: 700; letter-spacing: -.02em; }
  .name sup { font-size: 20px; font-weight: 500; vertical-align: super; margin-left: 2px; }
  .rule { width: 44px; height: 4px; border-radius: 2px; background: #FF5A05; margin: 22px 0 16px; }
  .tag { font-size: 19px; color: #4A4E50; }
</style></head><body><div class="box">
  <div class="row"><img src="${ICON}" alt=""><div class="name">Transleaf<sup>™</sup></div></div>
  <div class="rule"></div>
  <div class="tag">Read the web in two languages</div>
</div></body></html>`;
}

let renderN = 0;
async function renderJpeg(html, w, h, outName) {
  const tab = await openTab({ w, h });
  await tab.goto(put(`compose-${++renderN}.html`, html, MIME[".html"]));
  await tab.eval(`Promise.all([...document.images].map((i) => i.decode())).then(() => 1)`);
  await wait(150);
  fs.writeFileSync(path.join(OUT, outName), await tab.capture("jpeg", 92));
  await tab.close();
  console.log("wrote", path.join("store/screenshots", outName));
}

async function makeSet(key) {
  const set = SETS[key];
  const cap = set.captions;
  const img = (name, buf) => put(`${key}-${name}.png`, buf, MIME[".png"]);
  const page = (caption, label, view, extra = {}) => composeHtml({ caption, label, view, ...extra });

  const bilingual = await captureBilingual(key, set);
  await renderJpeg(page(cap.bilingual, set.host, img("bilingual", bilingual.png), { toolbarIcon: true }),
    1280, 800, `${key}-1-bilingual.jpg`);

  await renderJpeg(page(cap.selection, set.host, img("selection", await captureSelection(key, set)), { toolbarIcon: true }),
    1280, 800, `${key}-2-selection.jpg`);

  const popup = await capturePopup(set, bilingual.status);
  await renderJpeg(page(cap.popup, set.host, img("bilingual", bilingual.png),
    { toolbarIcon: true, popup: { url: img("popup", popup.png), w: popup.w, h: popup.h } }),
    1280, 800, `${key}-3-popup.jpg`);

  await renderJpeg(page(cap.settings, set.pageTitles.settings, img("settings", await captureSettings(set))),
    1280, 800, `${key}-4-settings.jpg`);

  await renderJpeg(page(cap.pdf, set.pageTitles.pdf, img("pdf", await capturePdf(key, set))),
    1280, 800, `${key}-5-pdf.jpg`);
}

const want = process.argv.slice(2);
const on = (k) => !want.length || want.includes(k);
fs.mkdirSync(OUT, { recursive: true });
try {
  if (on("en")) await makeSet("en");
  if (on("zh")) await makeSet("zh");
  if (on("promo")) await renderJpeg(promoHtml(), 440, 280, "promo-440x280.jpg");
} finally {
  try { ws.close(); } catch (_) {}
  server.close();
  cleanup();
}
process.exit(0);
