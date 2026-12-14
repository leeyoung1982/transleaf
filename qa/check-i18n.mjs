// 文案覆盖检查：脚本里的每个 tl("…")、页面里的每段中文都要有英文；其它语言的表要和英文表一一对应
import fs from 'node:fs';
const dir = process.cwd() + '/../extension/';
for (const f of fs.readdirSync(dir + 'i18n')) new Function(fs.readFileSync(dir + 'i18n/' + f, 'utf8'))();
const tables = globalThis.tlTables;
const en = tables.en;
const han = /[\u4e00-\u9fff]/;
const problems = [];
for (const f of ['i18n.js', 'popup.js', 'options.js', 'content.js', 'background.js', 'pdf-reader.js']) {
  for (const m of fs.readFileSync(dir + f, 'utf8').matchAll(/\btl\("((?:[^"\\]|\\.)*)"/g)) {
    const key = JSON.parse('"' + m[1] + '"');
    if (!(key in en)) problems.push('缺英文  ' + f + ': ' + key);
  }
}
for (const f of ['popup.html', 'options.html', 'pdf-reader.html']) {
  const raw0 = fs.readFileSync(dir + f, 'utf8');
  const html = raw0.replace(/<(script|style)[\s\S]*?<\/\1>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const texts = html.replace(/<[^>]+>/g, '\n').split('\n');
  for (const m of html.matchAll(/\b(?:placeholder|title|aria-label|alt)="([^"]*)"/g)) texts.push(m[1]);
  for (const raw of texts) {
    const key = raw.replace(/\s+/g, ' ').trim();
    // 语言的自称在任何界面语言下都原样显示
    if (key && han.test(key) && !(key in en) && !['简体中文', '繁體中文', '日本語'].includes(key)) problems.push('缺英文  ' + f + ': ' + key);
  }
  for (const code of Object.keys(tables)) {
    if (!raw0.includes('i18n/' + code + '.js')) problems.push(f + ' 没有加载 i18n/' + code + '.js');
  }
}
const vars = (s) => (s.match(/\{\d\}/g) || []).sort().join();
for (const [code, t] of Object.entries(tables)) {
  for (const k of Object.keys(en)) {
    if (!t[k]) problems.push(code + ' 缺少或为空  ' + k);
    else if (vars(t[k]) !== vars(k)) problems.push(code + ' 变量不一致  ' + k);
  }
  for (const k of Object.keys(t)) if (!(k in en)) problems.push(code + ' 多余的键  ' + k);
}
Object.entries(en).filter(([, v]) => han.test(v)).forEach(([k]) => problems.push('英文仍含中文  ' + k));
problems.forEach((p) => console.log(p));
console.log(problems.length ? '\nFAIL' : 'PASS 文案覆盖完整（' + Object.keys(tables).length + ' 种语言 × ' + Object.keys(en).length + ' 条）');
process.exit(problems.length ? 1 : 0);
