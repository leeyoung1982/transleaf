// Demo content for the store screenshots. All text here is original, written for this purpose.
// Each block is [tag, source text, translation]. The generator renders the source into a demo
// page and answers the extension's translation requests from the same table.

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

export const SETS = {
  // English listing: UI in English, a Japanese article translated into English.
  en: {
    navLang: "en-US",
    target: "English",
    host: "cha-to-koyomi.example",
    article: {
      htmlLang: "ja",
      masthead: "茶と暦",
      nav: ["暮らし", "お茶", "季節", "道具"],
      kicker: "暮らし ・ お茶",
      footer: "茶と暦 編集部",
      blocks: [
        ["h1", "焙じ茶の香りがする路地で", "In an alley that smells of roasted tea"],
        ["p.byline", "文・編集部　2026年11月8日　読了まで約4分", "Text by the editorial desk · November 8, 2026 · about a 4-minute read"],
        ["p", "商店街から一本入った細い路地に、午後になると香ばしい匂いが流れてくる。小さな茶舗の店先で、店主が焙烙を揺すりながら茶葉を焙じているのだ。",
          "One street back from the shopping arcade, a narrow alley fills with a toasty smell every afternoon. At the front of a small tea shop, the owner is roasting leaves, gently shaking an earthenware pan."],
        ["p", "焙じ茶は、摘み取った茶葉を強火で焙煎してつくる。高い温度にさらすことで苦みと渋みがやわらぎ、カフェインも少なくなるため、夕食のあとや寝る前にも飲みやすい。",
          "Hojicha is made by roasting picked tea leaves over high heat. The heat softens the bitterness and astringency and lowers the caffeine, so it is easy to drink after dinner or before bed."],
        ["h2", "淹れ方はむずかしくない", "Brewing it is not difficult"],
        ["p", "急須に茶葉を大さじ二杯。沸かしたての湯を注いで三十秒待つだけでいい。緑茶のように湯を冷ます必要はなく、熱いほど香りが立つ。",
          "Two tablespoons of leaves in a teapot. Pour in freshly boiled water and wait thirty seconds, nothing more. Unlike green tea, there is no need to cool the water first; the hotter it is, the more fragrant the cup."],
        ["p", "「むずかしく考えず、毎日の湯のみで気楽に飲んでほしい」と店主は話す。冬のあいだは、温めた牛乳で割る焙じ茶ラテもよく出るという。",
          "“Don't overthink it. I'd like people to drink it casually, from their everyday cup,” the owner says. Through the winter, hojicha lattes made with warm milk also sell well."],
        ["p", "茶葉は百グラムから量り売りしている。帰りがけに一袋買って帰ると、台所にまであの路地の匂いがついてくる。",
          "The leaves are sold by weight, from one hundred grams. Buy a bag on the way out, and the smell of that alley follows you all the way home to the kitchen."],
      ],
      selection: ["緑茶のように湯を冷ます必要はなく、熱いほど香りが立つ。",
        "Unlike green tea, there is no need to cool the water first; the hotter it is, the more fragrant the cup."],
    },
    pdf: {
      htmlLang: "de",
      name: "Wandern-im-Mittelgebirge",
      blocks: [
        ["h1", "Wandern im Mittelgebirge", "Hiking in the low mountains"],
        ["p.sub", "Ein kurzer Leitfaden für Tagestouren", "A short guide to day hikes"],
        ["h2", "Planung", "Planning"],
        ["p", "Eine Tagestour beginnt am Vorabend. Prüfen Sie die Wettervorhersage, die Länge der Strecke und die Höhenmeter. Als Faustregel gilt: Für vier Kilometer in der Ebene braucht man etwa eine Stunde, für je 300 Höhenmeter im Aufstieg eine weitere.",
          "A day hike begins the evening before. Check the weather forecast, the length of the route and the elevation gain. As a rule of thumb, four kilometres on level ground take about an hour, and every 300 metres of ascent add another."],
        ["h2", "Ausrüstung", "Equipment"],
        ["p", "Feste Schuhe mit Profilsohle sind wichtiger als jede andere Ausrüstung. In den Rucksack gehören außerdem eine Regenjacke, eine warme Schicht, ausreichend Wasser und eine Karte auf Papier, falls das Telefon keinen Empfang hat.",
          "Sturdy shoes with a treaded sole matter more than any other piece of equipment. The rucksack should also hold a rain jacket, a warm layer, enough water and a paper map in case the phone has no signal."],
        ["h2", "Unterwegs", "On the trail"],
        ["p", "Bleiben Sie auf den markierten Wegen und gehen Sie in einem Tempo, bei dem Sie sich noch unterhalten können. Planen Sie alle neunzig Minuten eine kurze Pause ein und kehren Sie um, wenn das Wetter umschlägt.",
          "Stay on the marked trails and walk at a pace that still lets you hold a conversation. Plan a short break every ninety minutes, and turn back if the weather changes."],
      ],
    },
    captions: {
      bilingual: "Read every page in two languages",
      selection: "Select text to translate it on the spot",
      popup: "Translate a page in one click",
      settings: "Works on install, or bring your own model",
      pdf: "Read PDFs side by side with their translation",
    },
    pageTitles: { settings: "Transleaf · Settings", pdf: "Transleaf PDF" },
  },

  // Simplified Chinese listing: UI in Chinese, an English article translated into Chinese.
  zh: {
    navLang: "zh-CN",
    target: "简体中文",
    host: "field-and-street.example",
    article: {
      htmlLang: "en",
      masthead: "Field & Street",
      nav: ["Cities", "Gardens", "Walks", "Seasons"],
      kicker: "Cities · Gardens",
      footer: "Field & Street, an independent journal",
      blocks: [
        ["h1", "The garden between two bus stops", "两个公交站之间的菜园"],
        ["p.byline", "By the city desk · November 8, 2026 · 4 min read", "城市版编辑部 · 2026年11月8日 · 阅读约 4 分钟"],
        ["p", "On a strip of land that used to collect shopping trolleys, forty raised beds now run in two neat rows. The neighbours built them over a single spring, using scaffolding boards a local builder no longer needed.",
          "这块狭长的空地过去只会堆着被丢弃的购物车，如今整齐地排着两行、共四十个种植箱。街坊们只用了一个春天就把它们搭好，木料是本地一位建筑商用不上的脚手架板。"],
        ["p", "Nobody owns a bed outright. Each household looks after one for a season, then moves along the row, so that everyone gets a turn in the sunny corner by the wall.",
          "没有哪一个种植箱是固定归谁的。每户人家照看一个箱子一季，然后顺着往下换，这样人人都能轮到墙边那个阳光最好的角落。"],
        ["h2", "What grows well in a small bed", "小小的种植箱里适合种什么"],
        ["p", "Leafy greens are the easy answer. Chard, rocket and spring onions tolerate shade, forgive a missed watering, and can be cut again and again from the same plant.",
          "最省心的是叶菜。莙荙菜、芝麻菜和小葱都耐阴，偶尔忘了浇水也不要紧，而且同一棵可以割了再长，反复采收。"],
        ["p", "Tomatoes are harder, but they are what the children ask for. This year the school next door grew its own seedlings on a classroom windowsill and planted them out in May.",
          "番茄要难种一些，却是孩子们最想要的。今年，隔壁小学在教室窗台上自己育了苗，五月里移栽到了园子里。"],
        ["p", "The beds are open to anyone who walks past. A chalkboard by the gate lists what is ready to pick this week, and asks only that visitors leave some for the next person.",
          "这些种植箱向每一位路过的人开放。门边的小黑板上写着这一周可以采摘的蔬菜，只请来访的人记得给下一位留一些。"],
      ],
      selection: ["Chard, rocket and spring onions tolerate shade, forgive a missed watering, and can be cut again and again from the same plant.",
        "莙荙菜、芝麻菜和小葱都耐阴，偶尔忘了浇水也不要紧，而且同一棵可以割了再长，反复采收。"],
    },
    pdf: {
      htmlLang: "en",
      name: "Hiking-in-the-Low-Mountains",
      blocks: [
        ["h1", "Hiking in the Low Mountains", "低山徒步"],
        ["p.sub", "A short guide to day hikes", "一日行程简明指南"],
        ["h2", "Planning", "行前计划"],
        ["p", "A day hike begins the evening before. Check the weather forecast, the length of the route and the elevation gain. As a rule of thumb, four kilometres on level ground take about an hour, and every 300 metres of ascent add another.",
          "一日徒步从前一天晚上就开始了。请查看天气预报、路线长度和累计爬升。一条经验法则是：平地每四公里大约需要一小时，每上升 300 米再加一小时。"],
        ["h2", "Equipment", "装备"],
        ["p", "Sturdy shoes with a treaded sole matter more than any other piece of equipment. The rucksack should also hold a rain jacket, a warm layer, enough water and a paper map in case the phone has no signal.",
          "一双鞋底有纹路的结实鞋子，比其他任何装备都重要。背包里还应该有一件雨衣、一层保暖衣物、足够的水，以及一张纸质地图，以防手机没有信号。"],
        ["h2", "On the trail", "在路上"],
        ["p", "Stay on the marked trails and walk at a pace that still lets you hold a conversation. Plan a short break every ninety minutes, and turn back if the weather changes.",
          "请走在有标记的步道上，保持还能边走边聊天的速度。每九十分钟安排一次短暂休息；天气转坏时，就原路返回。"],
      ],
    },
    captions: {
      bilingual: "两种语言，一起读",
      selection: "选中文字，就地翻译",
      popup: "一键翻译本页",
      settings: "装上就能用，也可以接入自己的模型",
      pdf: "PDF 原文与译文，左右对照",
    },
    pageTitles: { settings: "Transleaf · 设置", pdf: "Transleaf PDF" },
  },
};

// source text → translation, keyed with all whitespace removed (PDF extraction re-flows lines)
export const norm = (s) => String(s).replace(/\s+/g, "");
export function dictFor(set) {
  const d = {};
  for (const doc of [set.article, set.pdf]) {
    for (const [, src, tr] of doc.blocks) d[norm(src)] = tr;
  }
  d[norm(set.article.selection[0])] = set.article.selection[1];
  return d;
}

const tagOf = (t) => {
  const [tag, cls] = t.split(".");
  return [tag, cls ? ` class="${cls}"` : ""];
};
const renderBlocks = (blocks) => blocks.map(([t, src]) => {
  const [tag, cls] = tagOf(t);
  return `<${tag}${cls}>${esc(src)}</${tag}>`;
}).join("\n");

export function articleHtml(a) {
  const cjk = a.htmlLang === "ja";
  const serif = cjk
    ? `"Hiragino Mincho ProN","Yu Mincho",serif`
    : `"Iowan Old Style","Palatino","Georgia",serif`;
  const sans = cjk
    ? `"Hiragino Sans","Hiragino Kaku Gothic ProN",sans-serif`
    : `-apple-system,"Helvetica Neue",Arial,sans-serif`;
  return `<!doctype html><html lang="${a.htmlLang}"><head><meta charset="utf-8">
<title>${esc(a.blocks[0][1])} | ${esc(a.masthead)}</title>
<style>
  html { background: #fff; }
  body { margin: 0; color: #1d1d1b; font: 17px/1.8 ${serif}; -webkit-font-smoothing: antialiased; }
  header.site { border-bottom: 1px solid #e6e3dc; }
  header.site .in { max-width: 860px; margin: 0 auto; padding: 0 32px; height: 58px; display: flex; align-items: center; justify-content: space-between; }
  .mast { font: 700 21px/1 ${serif}; letter-spacing: ${cjk ? ".18em" : ".01em"}; }
  .mast i { display: inline-block; width: 9px; height: 9px; border-radius: 50%; background: #4f6b3a; margin-right: 10px; vertical-align: 2px; }
  nav { font: 13px/1 ${sans}; color: #6b6b66; display: flex; gap: 22px; }
  main { max-width: 660px; margin: 0 auto; padding: 30px 32px 60px; }
  .kicker { font: 600 12px/1 ${sans}; letter-spacing: .12em; color: #4f6b3a; text-transform: uppercase; }
  h1 { font: 700 ${cjk ? 31 : 35}px/1.3 ${serif}; margin: 12px 0 8px; letter-spacing: ${cjk ? ".03em" : "-.01em"}; }
  .head { margin-bottom: 22px; padding-bottom: 14px; border-bottom: 1px solid #eeebe4; }
  .byline { font: 13px/1.6 ${sans}; color: #7a7a74; margin: 0; }
  h2 { font: 700 21px/1.4 ${serif}; margin: 30px 0 8px; }
  p { margin: 0 0 18px; }
  footer { max-width: 660px; margin: 0 auto; padding: 18px 32px 40px; border-top: 1px solid #eeebe4; font: 12px/1.6 ${sans}; color: #9a9a94; }
</style></head><body>
<header class="site"><div class="in"><div class="mast"><i></i>${esc(a.masthead)}</div>
<nav>${a.nav.map((n) => `<span>${esc(n)}</span>`).join("")}</nav></div></header>
<main><article>
<div class="kicker" aria-hidden="true">${esc(a.kicker)}</div>
<div class="head">
${renderBlocks(a.blocks.slice(0, 2))}
</div>
${renderBlocks(a.blocks.slice(2))}
</article></main>
<footer>${esc(a.footer)}</footer>
</body></html>`;
}

// Printed to PDF by the generator, then opened in the extension's PDF reader.
export function pdfSourceHtml(d) {
  return `<!doctype html><html lang="${d.htmlLang}"><head><meta charset="utf-8"><title>${esc(d.blocks[0][1])}</title>
<style>
  @page { size: 5.6in 7.4in; margin: .62in .6in; }
  body { margin: 0; color: #111; font: 11.5pt/1.5 Georgia, "Times New Roman", serif; }
  h1 { font: 700 21pt/1.2 Georgia, serif; margin: 0 0 4pt; }
  .sub { font-style: italic; color: #444; margin: 0 0 20pt; padding-bottom: 12pt; border-bottom: .6pt solid #999; }
  h2 { font: 700 14.5pt/1.3 Georgia, serif; margin: 22pt 0 9pt; }
  p { margin: 0 0 20pt; text-align: left; hyphens: none; }
</style></head><body>
${renderBlocks(d.blocks)}
</body></html>`;
}
