// 界面文案：源语言是简体中文，其它语言按中文原文查表（查不到就显示中文）。
// 新增语言：在 TABLES 里加一张表，并在 pickLang 里加上对应的浏览器语言前缀。
(() => {
  if (globalThis.tl) return;

  const EN = {
    // ---- 通用 ----
    "设置": "Settings",
    "翻译": "Translate",
    "复制": "Copy",
    "已复制": "Copied",
    "复制失败": "Copy failed",
    "关闭": "Close",
    "打开": "Open",
    "失败": "Failed",
    "翻译中…": "Translating…",
    "翻译中": "Translating",
    "翻译失败": "Translation failed",
    "翻译本页": "Translate this page",
    "本地模型": "Local model",
    "（本地）": " (local)",
    "未知": "unknown",
    "。": ".",

    // ---- 弹窗 ----
    "还差一步：连接翻译服务": "One more step: connect a translation service",
    "填入你自己的 API Key 后就能翻译，大约 1 分钟。": "Add your own API key to start translating. It takes about a minute.",
    "去设置": "Open settings",
    "译成": "Translate into",
    "显示": "Display",
    "双语对照": "Bilingual",
    "只看译文": "Translation",
    "悬停显示": "Hover",
    "总是翻译这个网站": "Always translate this site",
    "翻译 PDF 文件 →": "Translate a PDF →",
    "翻译服务": "Translation service",
    "在设置里管理服务…": "Manage services in Settings…",
    "未选择": "None selected",
    "服务：": "Service: ",
    "主服务没有 Key，正在使用备用服务": "The main service has no key; using the backup service",
    "正在使用": "In use",
    "备用 · 出错时自动接替": "Backup · takes over on errors",
    "备用": "Backup",
    "正在使用的服务": "Service in use",
    "改用这个服务（原来的变成备用）": "Switch to this service (the current one becomes the backup)",
    "只连接了一个服务，可以在设置里再加一个备用。": "Only one service is connected. You can add a backup in Settings.",
    "已改用 {0}": "Switched to {0}",
    "这个页面无法翻译。如果刚安装扩展，请刷新页面后再试。": "This page can't be translated. If you just installed the extension, refresh the page and try again.",
    "显示原文": "Show original",
    "快捷键 {0}": "Shortcut {0}",
    "已翻译 {0} 段 · 本次约 ¥{1}": "Translated {0} paragraphs · about ¥{1}",
    "正在翻译{0}…": "Translating{0}…",
    "正在打开…": "Opening…",

    // ---- 设置页 ----
    "Transleaf · 设置": "Transleaf · Settings",
    "Transleaf 设置": "Transleaf Settings",
    "未连接": "Not connected",
    "已连接": "Connected",
    "连接失败": "Connection failed",
    "尚未测试": "Not tested yet",
    "测试中…": "Testing…",
    "连接翻译服务": "Connect a translation service",
    "Transleaf 用你自己的 API Key 直接调用翻译服务。Key 只保存在这台电脑上，不会经过 Butea 的服务器。": "Transleaf calls the translation service directly with your own API key. The key is stored only on this computer and never passes through Butea's servers.",
    "翻译专用模型": "Translation model",
    "推荐 · 便宜、快": "Recommended · cheap, fast",
    "通用大模型": "General LLM",
    "已经有 Key 时可用": "If you already have a key",
    "免费 · 内容不出本机": "Free · stays on your computer",
    "使用": "Uses ",
    "通义千问 Qwen-MT": "Qwen-MT (Tongyi Qianwen)",
    "。它是专门为翻译训练的模型，比通用大模型便宜，速度也更快，翻译一篇长文章通常不到一分钱。": ", a model trained specifically for translation. It is cheaper and faster than general LLMs; a long article usually costs less than ¥0.01.",
    "如果你已经有下面某个服务的 Key，可以直接使用。通用大模型翻译质量不错，但通常更贵、更慢。": "If you already have a key for one of these services, you can use it here. General LLMs translate well but usually cost more and run slower.",
    "安装": "Install ",
    "，并保持它在运行。": " and keep it running.",
    "在终端里下载一个翻译模型（二选一即可）：": "Download a translation model in a terminal (either one works):",
    "腾讯 Hy-MT2 1.8B · 体积小，普通电脑可用": "Tencent Hy-MT2 1.8B · small, runs on ordinary computers",
    "Google TranslateGemma 12B · 质量更高，建议 16GB 以上内存": "Google TranslateGemma 12B · higher quality, 16 GB+ of memory recommended",
    "点下面的「检测模型」，从列表里选一个。": "Click “Detect models” below and pick one from the list.",
    "本地服务地址": "Local server address",
    "模型": "Model",
    "先点「检测模型」": "Click “Detect models” first",
    "检测模型": "Detect models",
    "检测中…": "Detecting…",
    "连不上时请检查：① Ollama 是否已经启动；② Ollama 默认不接受浏览器扩展的请求，需要先放行。macOS 在终端运行下面的命令后重启 Ollama；Windows 请新建用户环境变量": "If it can't connect, check: ① Ollama is running; ② Ollama rejects requests from browser extensions by default, so allow them first. On macOS, run the command below in a terminal and restart Ollama; on Windows, create a user environment variable ",
    "，值为": " with the value ",
    "粘贴 Key，例如 sk-...": "Paste your key, e.g. sk-...",
    "已保存，粘贴新的 Key 可以替换": "Saved. Paste a new key to replace it",
    "还没有 Key？去服务商网站获取 →": "No key yet? Get one from the provider →",
    "保存并测试": "Save and test",
    "翻译偏好": "Preferences",
    "修改后自动保存。前两项也可以在弹窗里随时切换。": "Changes save automatically. The first two can also be switched from the popup.",
    "显示方式": "Display mode",
    "译文显示在每段原文下方": "Translation appears below each paragraph",
    "用译文替换原文": "Translation replaces the original",
    "鼠标停在段落上时显示译文": "Translation appears when you hover over a paragraph",
    "自动翻译所有网页": "Translate every page automatically",
    "打开网页就开始翻译，费用会相应增加": "Starts translating as soon as a page opens; costs rise accordingly",
    "划词翻译": "Selection translation",
    "选中一段文字后，旁边出现「翻译」按钮": "Select text and a “Translate” button appears next to it",
    "快捷键": "Shortcuts",
    "首次安装后，已经打开的网页需要刷新一次才能使用。": "After installing, refresh pages that were already open before using them.",
    "翻译 / 还原当前网页": "Translate / restore the current page",
    "翻译选中的文字": "Translate the selected text",
    "修改快捷键": "Change shortcuts",
    "今日用量": "Today's usage",
    "约": "About ",
    "· 翻译": " · ",
    "次。金额是估算值，以服务商账单为准；记录只保存在本机。": " translations. Amounts are estimates; your provider's bill is authoritative. Records stay on this computer.",
    "高级设置": "Advanced",
    "模型名称、接口地址、备用服务": "Model name, endpoint, backup service",
    "通义千问 · 千问AI平台（中国）": "Qwen · Qianwen AI Platform (China)",
    "通义千问 · 阿里云百炼（北京）": "Qwen · Alibaba Cloud Bailian (Beijing)",
    "通义千问 · QwenCloud 国际": "Qwen · QwenCloud International",
    "本地模型（通用提示词）": "Local model (general prompt)",
    "一般不需要改。只有使用自建或兼容接口时，才需要手动填写模型名称和接口地址。": "You rarely need to change these. Enter a model name and endpoint by hand only for self-hosted or compatible APIs.",
    "模型名称": "Model name",
    "接口地址": "Endpoint",
    "备用服务": "Backup service",
    "主服务出错（断网、超时、限流）时自动改用备用服务。已经翻好的段落不会重翻。": "When the main service fails (offline, timeout, rate limit), the backup takes over automatically. Paragraphs already translated are not redone.",
    "开启": "On",
    "服务商": "Provider",
    "只保存在本机": "Stored on this computer only",
    "测试备用服务": "Test backup service",
    "备份与清除": "Backup and reset",
    "导出的文件里包含你的 Key，请妥善保管。换电脑或重装扩展后，可以用它恢复全部设置。": "The exported file contains your key, so keep it safe. Use it to restore all settings after reinstalling or switching computers.",
    "导出设置": "Export settings",
    "导入设置": "Import settings",
    "清除本机保存的 Key": "Clear the saved key",
    "· Butea Studio 出品": " · A Butea Studio product",
    "已保存": "Saved",
    "千问AI平台": "Qianwen AI Platform",
    "阿里云百炼": "Alibaba Cloud Bailian",
    "QwenCloud 国际": "QwenCloud International",
    "Key 无效，或者和所选服务商不匹配（401）": "Invalid key, or it doesn't match the selected provider (401)",
    "这个 Key 没有权限（403）": "This key lacks permission (403)",
    "接口地址或模型名称不对（404）": "Wrong endpoint or model name (404)",
    "请求太频繁，或余额不足（429）": "Too many requests, or insufficient balance (429)",
    "服务商暂时出错（{0}）": "Provider error, try again later ({0})",
    "✓ 连接成功": "✓ Connected",
    "✓ 连接成功 · {0}": "✓ Connected · {0}",
    "超过 15 秒没有响应": "No response after 15 seconds",
    "连不上：请检查网络、代理或接口地址": "Can't connect: check your network, proxy or endpoint",
    "请先填入 Key": "Enter a key first",
    "请先点「检测模型」并选一个模型": "Click “Detect models” and pick a model first",
    "请先填入备用服务的 Key": "Enter the backup service key first",
    "请先填入模型名称": "Enter a model name first",
    "在线 · 找到 {0} 个模型": "Online · models found: {0}",
    "在线，但还没有下载任何模型": "Online, but no models have been downloaded yet",
    "本地服务拒绝了扩展的请求（403）": "The local server rejected the extension's request (403)",
    "本地服务有响应但出错（{0}）": "The local server responded with an error ({0})",
    "超过 4 秒没有响应": "No response after 4 seconds",
    "连不上本地服务": "Can't reach the local server",
    "（备选接管）": " (backup took over)",
    "（主服务）": " (main service)",
    "上次翻译：{0}": "Last translation: {0}",
    "最近错误：": "Last error: ",
    "未填写": "not set",
    "正在使用：": "In use: ",
    "已自动保存 ": "Auto-saved ",
    "已保存 ": "Saved ",
    "已保存，但还没有填 Key": "Saved, but there is no key yet",
    "这不是 Transleaf 的设置文件": "This isn't a Transleaf settings file",
    "设置已导入": "Settings imported",
    "已清除本机保存的 Key": "Saved key cleared",

    // ---- 网页内（进度条、划词卡片） ----
    "点击还原原文": "Click to restore the original",
    " · 备选": " · backup",
    " · 缓存 ": " · cached ",
    "（备选）": " (backup)",
    "备选": "backup",
    "Transleaf 翻译失败：": "Transleaf translation failed: ",
    "打开设置": "Open settings",
    "扩展刚更新，请刷新页面后再试": "The extension was just updated. Refresh the page and try again",
    "需要刷新": "Refresh needed",
    "已翻译过 · 免费": "Already translated · free",
    "（翻译失败，详见页面顶部提示）": "(Translation failed. See the notice at the top of the page)",
    "先在设置里填 API Key": "Add an API key in Settings first",
    "这是编辑器渲染的页面，整页对照暂不支持；选中文字可以直接划词翻译": "This page is rendered by an editor, so full-page translation isn't supported. Select text to translate it instead",
    "没有找到可翻译的段落": "No translatable paragraphs found",

    // ---- PDF 阅读页 ----
    "Transleaf PDF · 双语阅读": "Transleaf PDF · Bilingual reader",
    "双语阅读": "Bilingual reader",
    "打开 PDF": "Open PDF",
    "粘贴 PDF 链接": "Paste a PDF link",
    "把 PDF 拖进来": "Drop a PDF here",
    "支持文字版 PDF；扫描件可以逐页用 OCR 识别（英文、简体中文）。": "Works with text PDFs. Scanned pages can be recognised with OCR one page at a time (English, Simplified Chinese).",
    "选择 PDF 文件": "Choose a PDF file",
    "也可以在顶部粘贴 PDF 链接，或从网页拖入。": "You can also paste a PDF link at the top, or drag one in from a web page.",
    "上一页": "Previous page",
    "下一页": "Next page",
    "缩小": "Zoom out",
    "放大": "Zoom in",
    "适应宽度": "Fit width",
    "翻页后自动翻译": "Translate on page turn",
    "OCR 本页": "OCR this page",
    "渲染中…": "Rendering…",
    "本页译文": "Translation of this page",
    "加载页面后自动提取段落。": "Paragraphs are extracted once the page loads.",
    "Transleaf 选译": "Transleaf selection",
    "本页没有可提取的文字。可能是扫描件，点「OCR 本页」识别后再翻译。": "No extractable text on this page. It may be a scan: click “OCR this page”, then translate.",
    "{0} 段": "{0} paragraphs",
    " · 缓存": " · cached",
    "本页没有可翻译的文字": "Nothing to translate on this page",
    "请先在设置里连接翻译服务": "Connect a translation service in Settings first",
    "扩展刚更新，请刷新此页后再试": "The extension was just updated. Refresh this page and try again",
    "重新翻译": "Translate again",
    "翻译连接中断，请重试": "Connection lost. Please try again",
    "OCR 组件未加载": "OCR component not loaded",
    "首次 OCR 需要加载识别引擎，请稍候…": "Loading the OCR engine for the first time, please wait…",
    "OCR 没有识别到文字": "OCR found no text",
    "OCR 完成，共 {0} 段": "OCR done: {0} paragraphs",
    "OCR 失败：": "OCR failed: ",
    "正在提取本页文字…": "Extracting text…",
    "正在打开 PDF…": "Opening PDF…",
    "打开 PDF 失败：": "Couldn't open the PDF: ",
    "请选择 PDF 文件": "Please choose a PDF file",
    "正在下载 PDF…": "Downloading PDF…",
    "无法打开链接：": "Couldn't open the link: ",
    "缓存命中 · 0 token": "Cached · 0 tokens",
    " · 仅本次": " · this request only",

    // ---- 后台：提示与报错 ----
    "\n（模型：{0} @ {1}）": "\n(model: {0} @ {1})",
    "本地模型刚失败过，这次直接用备选：{0}": "The local model just failed; using the backup: {0}",
    "主模型未配置，使用备选：{0}": "The main model isn't set up; using the backup: {0}",
    "主模型失败，已切换到备选：{0}": "The main model failed; switched to the backup: {0}",
    "未知错误": "Unknown error",
    "已取消": "Cancelled",
    "还没有配置 API Key：点扩展图标 → 设置，填一个 Key。": "No API key yet: click the extension icon → Settings and add one.",
    "服务商没有返回流式响应。": "The provider didn't return a streaming response.",
    "Qwen-MT 返回为空：检查模型名与 target_lang。": "Qwen-MT returned nothing: check the model name and target language.",
    "翻译结果为空：换一段文字，或换模型试试。": "Empty translation: try other text or another model.",
    "请求超时：模型 {0} 秒没有响应，已放弃这一段。检查网络/本地服务，或换模型试试。": "Timed out: no response from the model in {0} seconds, so this paragraph was skipped. Check your network or local server, or try another model.",
    "本地模型刚刚失败过，已暂时跳过（60 秒后自动重试）。": "The local model just failed and is skipped for now (retries automatically in 60 seconds).",
    "模型没有按约定返回 JSONL：换 DeepSeek/GPT，或改用 Qwen-MT 预设。": "The model didn't return the expected format: try DeepSeek/GPT, or switch to Qwen-MT.",
    "模型只返回了部分段落：成功的已保留，其余交给备选；没有备选请重试一次。": "The model returned only some paragraphs: those are kept and the rest go to the backup. With no backup, please retry.",
    "网络失败：检查 Base URL、代理或网络。": "Network error: check the endpoint, proxy or connection.",
    "网络失败（{0}）：检查 Base URL、代理或网络。": "Network error ({0}): check the endpoint, proxy or connection.",
    "401：Key 无效，或与 Base URL 不属于同一平台/地域。": "401: invalid key, or it belongs to a different platform or region than the endpoint.",
    "403：无权限，或服务商禁止该调用方式。": "403: no permission, or the provider blocks this kind of call.",
    "404：Base URL 或模型名不对（检查 /v1 路径）。": "404: wrong endpoint or model name (check the /v1 path).",
    "429：请求太快或额度不足{0}。已自动重试；仍失败请等几秒，或检查余额/免费额度。": "429: too many requests or quota exhausted{0}. Retried automatically; if it still fails, wait a few seconds or check your balance.",
    "（{0}）": " ({0})",
    "：服务商异常，稍后重试。": ": provider error, try again later.",
  };

  const TABLES = { en: EN };

  function pickLang() {
    const l = String((globalThis.navigator && navigator.language) || "en").toLowerCase();
    return l.startsWith("zh") ? "zh" : "en";
  }
  const lang = pickLang();
  const table = TABLES[lang] || null;

  globalThis.tlLang = lang;
  globalThis.tl = (key, ...args) => {
    const s = (table && table[key]) || key;
    return args.length ? s.replace(/\{(\d)\}/g, (_, i) => String(args[i])) : s;
  };

  // 没设置过"译成"时的默认值：跟浏览器语言走
  globalThis.tlDefaultTarget = () => {
    const l = String((globalThis.navigator && navigator.language) || "").toLowerCase();
    if (/^zh-(tw|hk|mo|hant)/.test(l)) return "繁體中文";
    if (l.startsWith("zh")) return "简体中文";
    if (l.startsWith("ja")) return "日本語";
    return "English";
  };

  // 只处理扩展自己的页面（<html data-tl-page>），绝不动用户正在看的网页
  const root = globalThis.document && document.documentElement;
  if (!root || !root.hasAttribute("data-tl-page")) return;
  root.lang = lang === "zh" ? "zh-CN" : lang;
  if (!table) return;
  document.title = tl(document.title);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const tag = n.parentElement && n.parentElement.tagName;
    if (tag === "SCRIPT" || tag === "STYLE") continue;
    const key = n.nodeValue.replace(/\s+/g, " ").trim();
    if (key && table[key]) n.nodeValue = table[key];
  }
  root.querySelectorAll("[placeholder],[title],[aria-label],[alt]").forEach((el) => {
    ["placeholder", "title", "aria-label", "alt"].forEach((a) => {
      const v = el.getAttribute(a);
      if (v && table[v]) el.setAttribute(a, table[v]);
    });
  });
})();
