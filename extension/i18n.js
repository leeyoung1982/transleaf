// 多语言支持：界面文案查表 + 目标语言列表 + "这段文字是不是已经是目标语言"的判断。
// 界面文案的源语言是简体中文，其它语言放在 i18n/<语言>.js，按中文原文查表（查不到就显示中文）。
// 新增界面语言：加一个 i18n/xx.js，在 UI_LANGS 里加一行，并把文件加进
// manifest.json、三个 html 和 background.js 的加载列表，再加一份 _locales。
(() => {
  if (globalThis.tl) return;

  const browserLang = String((globalThis.navigator && navigator.language) || "en").toLowerCase();

  // 有界面文案的语言：[代码, 自称]。顺序和下面"译成"列表的前几项一致。
  const UI_LANGS = [
    ["zh", "简体中文"], ["zh-TW", "繁體中文"], ["en", "English"], ["ja", "日本語"], ["ko", "한국어"],
    ["es", "Español"], ["fr", "Français"], ["de", "Deutsch"], ["pt", "Português"], ["ru", "Русский"],
  ];
  const UI = UI_LANGS.map((l) => l[0]);
  function pickLang() {
    if (/^zh-(tw|hk|mo|hant)/.test(browserLang)) return "zh-TW";
    if (browserLang.startsWith("zh")) return "zh";
    const short = browserLang.split("-")[0];
    return UI.includes(short) ? short : "en";
  }
  const root = globalThis.document && document.documentElement;
  const isPage = !!(root && root.hasAttribute("data-tl-page"));

  // 用户在设置里选的界面语言存在扩展存储里（异步）。扩展自己的页面另外在 localStorage
  // 留一份副本，这样打开页面时能同步读到，不会先闪一下别的语言。
  let saved = "";
  if (isPage) { try { saved = localStorage.getItem("tl_ui") || ""; } catch (_) {} }

  let lang, table;
  function setLang(code) {
    lang = UI.includes(code) ? code : pickLang();
    table = (globalThis.tlTables || {})[lang] || null;
    globalThis.tlLang = lang;
  }
  setLang(saved);

  globalThis.tl = (key, ...args) => {
    const s = (table && table[key]) || key;
    return args.length ? s.replace(/\{(\d)\}/g, (_, i) => String(args[i])) : s;
  };

  const store = globalThis.chrome && chrome.storage && chrome.storage.local;
  if (store) {
    const sync = (settings) => {
      const want = (settings && settings.uiLang) || "";
      if (!isPage) return setLang(want);
      if (want === saved) return;
      try { localStorage.setItem("tl_ui", want); } catch (_) { return; }
      location.reload();
    };
    try {
      Promise.resolve(store.get("butea_settings")).then((d) => sync(d && d.butea_settings)).catch(() => {});
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes.butea_settings) sync(changes.butea_settings.newValue);
      });
    } catch (_) {}
  }

  // ---- 可以译成的语言：[保存在设置里的名字（该语言的自称）, 英文名, 语言代码] ----
  const LANGS = [
    ["简体中文", "Simplified Chinese", "zh"],
    ["繁體中文", "Traditional Chinese", "zh-tw"],
    ["English", "English", "en"],
    ["日本語", "Japanese", "ja"],
    ["한국어", "Korean", "ko"],
    ["Español", "Spanish", "es"],
    ["Français", "French", "fr"],
    ["Deutsch", "German", "de"],
    ["Português", "Portuguese", "pt"],
    ["Русский", "Russian", "ru"],
    ["Italiano", "Italian", "it"],
    ["Nederlands", "Dutch", "nl"],
    ["Polski", "Polish", "pl"],
    ["Українська", "Ukrainian", "uk"],
    ["Türkçe", "Turkish", "tr"],
    ["العربية", "Arabic", "ar"],
    ["हिन्दी", "Hindi", "hi"],
    ["ไทย", "Thai", "th"],
    ["Tiếng Việt", "Vietnamese", "vi"],
    ["Bahasa Indonesia", "Indonesian", "id"],
  ];
  const byId = new Map(LANGS.map((l) => [l[0], l]));
  globalThis.tlLangs = LANGS.map((l) => l[0]);

  // 给 Qwen-MT 的 target_lang：英文名，简体中文叫 Chinese
  globalThis.tlLangName = (target) => {
    const l = byId.get(target);
    if (!l) return target;
    return l[2] === "zh" ? "Chinese" : l[1];
  };
  // 地方小的时候用的缩写：EN、JA…，两种中文用"简""繁"
  globalThis.tlLangCode = (target) => {
    const l = byId.get(target);
    if (!l) return target;
    return l[2] === "zh" ? "简" : l[2] === "zh-tw" ? "繁" : l[2].toUpperCase();
  };
  // 写进提示词：英文名 + 自称，模型两种都认得
  globalThis.tlLangPrompt = (target) => {
    const l = byId.get(target);
    return !l || l[0] === l[1] ? target : l[1] + " (" + l[0] + ")";
  };

  // 没设置过"译成"时的默认值：跟浏览器语言走
  globalThis.tlDefaultTarget = () => {
    if (/^zh-(tw|hk|mo|hant)/.test(browserLang)) return "繁體中文";
    const short = browserLang.split("-")[0];
    const hit = LANGS.find((l) => l[2] === short);
    return hit ? hit[0] : "English";
  };

  // ---- 语言判断 ----
  // 拉丁字母的语言靠常用虚词区分。除了能译成的语言，还放了瑞典语这种常见的原文语言，
  // 免得它的段落被当成英语而跳过。
  const STOP = {
    en: "the and of to in is that for with on are was this be as at by it from have not or an",
    es: "el la de que y en los las del se por con una un para es no su al lo como más",
    fr: "le la les de des et un une du en est que pour dans qui pas sur au ne ce il",
    de: "der die das und ist nicht ein eine den zu von mit dem für auf im sich des auch es",
    pt: "o a de que e do da em um uma para os as não com por se dos na no mais é",
    it: "il la di che e un una per in del è non con le dei si da al lo gli sono",
    vi: "và của là có trong được cho không một những các với này để người",
    id: "yang dan di ini itu dengan untuk dari tidak pada dalam akan ke ada juga adalah",
    tr: "ve bir bu için ile da de çok ne daha gibi en olarak ama var değil",
    nl: "de het een van en in is dat op te zijn voor met niet aan er maar om ook als",
    pl: "i w nie na z się do to że jest o jak ale po co tak za od",
    sv: "och i att det som en på är av för med till den har de inte om ett",
  };
  const STOP_SETS = Object.entries(STOP).map(([code, words]) => [code, new Set(words.split(" "))]);

  // 返回最像的拉丁字母语言代码；线索不足或并列时返回 ""
  globalThis.tlDetectLatin = (text) => {
    const words = String(text || "").toLowerCase().match(/\p{L}+/gu) || [];
    let best = "", top = 0, second = 0;
    for (const [code, set] of STOP_SETS) {
      let n = 0;
      for (const w of words) if (set.has(w)) n++;
      if (n > top) { second = top; top = n; best = code; }
      else if (n > second) second = n;
    }
    return top > second ? best : "";
  };

  const SCRIPTS = {
    ko: /[가-힯]/g,
    ar: /[؀-ۿ]/g,
    th: /[฀-๿]/g,
    hi: /[ऀ-ॿ]/g,
  };
  // 只在简体或只在繁体里出现的常用字，用来分辨两种中文
  const SIMP = "这们来时个说国为会对学发经过还进没问题关开门长东车见现电话让边应该实际后里么样点儿无与产业务员";
  const TRAD = "這們來時個說國為會對學發經過還進沒問題關開門長東車見現電話讓邊應該實際後裡麼樣點兒無與產業務員";
  const SIMP_ONLY = new Set(), TRAD_ONLY = new Set();
  for (let i = 0; i < SIMP.length; i++) {
    if (SIMP[i] !== TRAD[i]) { SIMP_ONLY.add(SIMP[i]); TRAD_ONLY.add(TRAD[i]); }
  }
  const count = (text, re) => (text.match(re) || []).length;

  // 这段文字是不是已经是目标语言（是的话就不用翻）。
  // pageLang：可选，返回整页语言代码的函数，短句线索不足时用。
  globalThis.tlIsTarget = (text, target, pageLang) => {
    const l = byId.get(target);
    if (!l || !text) return false;
    const code = l[2];
    const len = text.length;

    if (code === "zh" || code === "zh-tw") {
      const han = count(text, /[一-鿿]/g);
      const kana = count(text, /[぀-ヿ]/g);
      if (!(han / len > 0.5 && kana / len < 0.05)) return false;
      let simp = 0, trad = 0;
      for (const ch of text) {
        if (SIMP_ONLY.has(ch)) simp++;
        else if (TRAD_ONLY.has(ch)) trad++;
      }
      return code === "zh" ? trad <= simp : simp <= trad;
    }
    if (code === "ja") return count(text, /[぀-ヿ]/g) / len > 0.2;
    if (SCRIPTS[code]) return count(text, SCRIPTS[code]) / len > 0.4;
    if (code === "ru" || code === "uk") {
      // 俄语和乌克兰语都用西里尔字母，靠各自独有的字母区分
      if (count(text, /[Ѐ-ӿ]/g) / len <= 0.4) return false;
      const uk = count(text, /[іїєґІЇЄҐ]/g), ru = count(text, /[ыэъёЫЭЪЁ]/g);
      if (uk !== ru) return (uk > ru) === (code === "uk");
      const page = pageLang ? pageLang() : "";
      return page === "uk" || page === "ru" ? page === code : code === "ru";
    }

    if (count(text, /[A-Za-zÀ-ɏḀ-ỿ]/g) / len <= 0.6) return false;
    const guess = tlDetectLatin(text) || (pageLang ? pageLang() : "");
    return guess ? guess === code : code === "en";
  };

  // 不需要 Key 就能用的引擎
  globalThis.tlKeyless = (provider) => provider === "chrome-builtin" || provider === "local-hy" || provider === "ollama";

  // Chrome 内置翻译用的语言代码
  globalThis.tlLangBcp = (target) => {
    const l = byId.get(target);
    if (!l) return "";
    return l[2] === "zh-tw" ? "zh-Hant" : l[2];
  };

  // 粗略猜原文语言（内置语言检测不可用时的退路），猜不出返回 ""
  globalThis.tlGuessLang = (text) => {
    const len = (text || "").length;
    if (!len) return "";
    const kana = count(text, /[぀-ヿ]/g);
    if (kana / len > 0.1) return "ja";
    if (count(text, /[一-鿿]/g) / len > 0.3) {
      let simp = 0, trad = 0;
      for (const ch of text) {
        if (SIMP_ONLY.has(ch)) simp++;
        else if (TRAD_ONLY.has(ch)) trad++;
      }
      return trad > simp ? "zh-Hant" : "zh";
    }
    for (const code in SCRIPTS) if (count(text, SCRIPTS[code]) / len > 0.3) return code;
    if (count(text, /[Ѐ-ӿ]/g) / len > 0.3) {
      return count(text, /[іїєґІЇЄҐ]/g) > count(text, /[ыэъёЫЭЪЁ]/g) ? "uk" : "ru";
    }
    if (count(text, /[A-Za-zÀ-ɏḀ-ỿ]/g) / len > 0.5) return tlDetectLatin(text);
    return "";
  };

  // ---- 以下只处理扩展自己的页面（<html data-tl-page>），绝不动用户正在看的网页 ----
  if (!isPage) return;
  root.lang = lang === "zh" ? "zh-CN" : lang;

  document.querySelectorAll("select[data-tl-langs]").forEach((sel) => {
    LANGS.forEach((l) => sel.add(new Option(l[0], l[0])));
  });
  document.querySelectorAll("select[data-tl-ui]").forEach((sel) => {
    UI_LANGS.forEach((l) => sel.add(new Option(l[1], l[0])));
  });

  if (!table) return;
  root.style.setProperty("--tl-show", JSON.stringify(tl("展开")));
  root.style.setProperty("--tl-hide", JSON.stringify(tl("收起")));
  document.title = tl(document.title);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const tag = n.parentElement && n.parentElement.tagName;
    if (tag === "SCRIPT" || tag === "STYLE" || tag === "OPTION") continue;
    const key = n.nodeValue.replace(/\s+/g, " ").trim();
    if (key && table[key]) n.nodeValue = table[key];
  }
  root.querySelectorAll("option").forEach((o) => {
    const key = o.textContent.trim();
    if (table[key]) o.textContent = table[key];
  });
  root.querySelectorAll("[placeholder],[title],[aria-label],[alt]").forEach((el) => {
    ["placeholder", "title", "aria-label", "alt"].forEach((a) => {
      const v = el.getAttribute(a);
      if (v && table[v]) el.setAttribute(a, table[v]);
    });
  });
})();
