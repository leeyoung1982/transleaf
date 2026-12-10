// 文案覆盖检查：脚本里的每个 tl("…")、页面里的每段中文，都必须在 i18n.js 的英文表里有对应项
import fs from 'node:fs';
const dir = process.cwd() + '/../extension/';
const src = fs.readFileSync(dir + 'i18n.js', 'utf8');
const table = new Function(src.slice(src.indexOf('const EN = {') , src.indexOf('const TABLES')) + '; return EN;')();
const han = /[一-鿿]/;
const autonyms = new Set(['简体中文', '繁體中文', '日本語']);
const missing = [];
for (const f of ['popup.js', 'options.js', 'content.js', 'background.js', 'pdf-reader.js']) {
  for (const m of fs.readFileSync(dir + f, 'utf8').matchAll(/\btl\("((?:[^"\\]|\\.)*)"/g)) {
    const key = JSON.parse('"' + m[1] + '"');
    if (!(key in table)) missing.push(f + ': ' + key);
  }
}
for (const f of ['popup.html', 'options.html', 'pdf-reader.html']) {
  const html = fs.readFileSync(dir + f, 'utf8').replace(/<(script|style)[\s\S]*?<\/\1>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const texts = html.replace(/<[^>]+>/g, '\n').split('\n');
  for (const m of html.matchAll(/\b(?:placeholder|title|aria-label|alt)="([^"]*)"/g)) texts.push(m[1]);
  for (const raw of texts) {
    const key = raw.replace(/\s+/g, ' ').trim();
    if (key && han.test(key) && !autonyms.has(key) && !(key in table)) missing.push(f + ': ' + key);
  }
}
const empty = Object.entries(table).filter(([, v]) => !v || han.test(v)).map(([k]) => k);
missing.forEach((m) => console.log('缺英文  ' + m));
empty.forEach((k) => console.log('英文为空或仍含中文  ' + k));
console.log(missing.length + empty.length ? '\nFAIL' : 'PASS 英文文案覆盖完整（' + Object.keys(table).length + ' 条）');
process.exit(missing.length + empty.length ? 1 : 0);
