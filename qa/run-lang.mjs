// 语言判断：一段文字是不是已经是目标语言（是的话整页翻译会跳过它）
import fs from 'node:fs';
new Function(fs.readFileSync(process.cwd() + '/../extension/i18n.js', 'utf8'))();
const cases = [
  ['The quick brown fox jumps over the lazy dog and runs away.', 'English', true],
  ['El gobierno anunció que las nuevas medidas entrarán en vigor para todos los ciudadanos.', 'English', false],
  ['El gobierno anunció que las nuevas medidas entrarán en vigor para todos los ciudadanos.', 'Español', true],
  ['Die Regierung hat angekündigt, dass die neuen Regeln für alle Bürger gelten und nicht verhandelbar sind.', 'Deutsch', true],
  ['Die Regierung hat angekündigt, dass die neuen Regeln für alle Bürger gelten und nicht verhandelbar sind.', 'English', false],
  ['Le gouvernement a annoncé que les nouvelles mesures sont pour tous les citoyens.', 'Français', true],
  ['Le gouvernement a annoncé que les nouvelles mesures sont pour tous les citoyens.', 'Español', false],
  ['O governo anunciou que as novas medidas não são para todos os cidadãos.', 'Português', true],
  ['Il governo ha annunciato che le nuove misure non sono per tutti i cittadini.', 'Italiano', true],
  ['De regering heeft aangekondigd dat het nieuwe beleid niet voor iedereen is.', 'English', false],
  ['Chính phủ thông báo rằng các biện pháp mới được áp dụng cho những người này.', 'Tiếng Việt', true],
  ['Pemerintah mengumumkan bahwa kebijakan ini tidak berlaku untuk semua warga yang ada di dalam negeri.', 'Bahasa Indonesia', true],
  ['Hükümet yeni kurallar için bir açıklama yaptı ve bu çok önemli olarak görülüyor.', 'Türkçe', true],
  ['这是一个关于国际问题的时候，我们应该怎么说。', '简体中文', true],
  ['这是一个关于国际问题的时候，我们应该怎么说。', '繁體中文', false],
  ['這是一個關於國際問題的時候，我們應該怎麼說。', '繁體中文', true],
  ['這是一個關於國際問題的時候，我們應該怎麼說。', '简体中文', false],
  ['これは日本語の文章です。翻訳する必要はありません。', '日本語', true],
  ['これは日本語の文章です。翻訳する必要はありません。', '简体中文', false],
  ['이것은 한국어 문장입니다. 번역할 필요가 없습니다.', '한국어', true],
  ['이것은 한국어 문장입니다. 번역할 필요가 없습니다.', 'English', false],
  ['Правительство объявило о новых мерах для всех граждан.', 'Русский', true],
  ['أعلنت الحكومة عن إجراءات جديدة لجميع المواطنين.', 'العربية', true],
  ['รัฐบาลประกาศมาตรการใหม่สำหรับประชาชนทุกคน', 'ไทย', true],
  ['सरकार ने सभी नागरिकों के लिए नए उपायों की घोषणा की।', 'हिन्दी', true],
  ['The quick brown fox jumps over the lazy dog and runs away.', '한국어', false],
  ['De regering heeft aangekondigd dat het nieuwe beleid niet voor iedereen is.', 'Nederlands', true],
  ['Rząd ogłosił, że nowe przepisy nie są dla wszystkich i że to jest ważne.', 'Polski', true],
  ['Rząd ogłosił, że nowe przepisy nie są dla wszystkich i że to jest ważne.', 'English', false],
  ['Уряд оголосив про нові заходи для всіх громадян країни, і це є важливим.', 'Українська', true],
  ['Уряд оголосив про нові заходи для всіх громадян країни, і це є важливим.', 'Русский', false],
  ['Правительство объявило о новых мерах для всех граждан, и это было важно.', 'Українська', false],
];
let ok = 0;
for (const [text, target, want] of cases) {
  const got = tlIsTarget(text, target);
  if (got === want) ok++;
  console.log((got === want ? 'PASS ' : 'FAIL ') + target + (want ? ' 认得自己的语言' : ' 不把别的语言当成自己') + '  → ' + text.slice(0, 28));
}
// 线索不足的短句按整页语言判断
const short = [['Home', 'English', 'en', true], ['Home', 'English', 'es', false], ['Inicio', 'Español', 'es', true], ['Settings', 'English', '', true]];
for (const [text, target, page, want] of short) {
  const got = tlIsTarget(text, target, () => page);
  if (got === want) ok++;
  console.log((got === want ? 'PASS ' : 'FAIL ') + '短句按整页语言（' + (page || '未知') + '）判断  → ' + text + ' / ' + target);
}
const names = tlLangs.map((l) => tlLangName(l));
const namesOk = tlLangs.length === 20 && names.every((n) => /^[A-Za-z ]+$/.test(n)) && tlLangName('简体中文') === 'Chinese';
console.log((namesOk ? 'PASS ' : 'FAIL ') + '每种目标语言都有给模型用的英文名  → ' + names.join(', '));
if (namesOk) ok++;
const total = cases.length + short.length + 1;
console.log('\n' + ok + '/' + total + ' 通过');
process.exit(ok === total ? 0 : 1);
