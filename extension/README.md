# Transleaf · Chrome 扩展（文本翻译版）

AI 文本翻译层：网页双语对照、划词/选段翻译、X 推文翻译。默认用 Chrome 内置的本机翻译，装上就能用；也可以接入自己的模型（BYOK）。所有请求从扩展后台发出，Key 不暴露给网页。

## 安装（Load unpacked）

1. Chrome 地址栏打开 `chrome://extensions`
2. 右上角打开 **开发者模式**
3. 点 **加载已解压的扩展程序**，选择本目录 `extension/`
4. 默认引擎是 Chrome 内置翻译（电脑版 Chrome 138+），不用配置；第一次翻译某种语言时会下载约 80 MB 的语言包
5. 想用自己的模型：点扩展图标 → 右上角齿轮，在「选择翻译引擎」里选专用翻译模型（Qwen-MT / DeepL / Hy-MT / 其他）、通用大模型或本地模型，填入 Key，点 **保存并测试**
6. 打开任意网页，按 `⌘⇧Y`（Mac）或 `Alt+T`（Windows），或点扩展图标 → **翻译本页**

> 安装前已经打开的页面需要刷新一次，content script 才会注入。
> 想翻译 `file://` 本地 HTML，需要在扩展详情里打开「允许访问文件网址」。
> 服务商 / Base URL / Key 改动后会自动写入 `chrome.storage.local`；如果刚改完就立刻重载扩展，建议等半秒让写入完成。

## 功能

- 网页段落级双语对照（`h1–h4 / p / li / td / th / blockquote / dd / dt / figcaption`）
- **正文优先**：优先 `main` / `article` / 文档正文根节点，跳过 `nav`、`aside`、侧栏和页脚
- **文档站适配**：Notion 用 `[data-block-id]`；飞书用 `.bear-web-x-container` + `.ace-line`；Confluence 用 `#main-content`，避免翻页面导航
- 视口优先：先翻当前屏幕，再翻屏幕下方，其余按文档顺序
- 流式渲染：译文逐段出现，带 shimmer 占位
- 三种模式：**对照**（译文在下方）、**悬浮**（悬停段落才显示）、**仅译文**（隐藏原文段落，只显示译文）
- 动态内容：滚动/SPA 新增的段落会自动补翻（debounce 900ms）
- **站点自动翻译**：popup 里按域名记住开关；全局自动翻译关闭时也可以单站开启
- **2C 设置页**：服务商卡片、Key、保存并测试；模型/Base URL 等收进「高级设置」，不默认打扰
- Qwen-MT 专用适配器：`translation_options`、**3–5 段合并成一次请求**（保留空行）、429 自动退避重试
- 其他模型：JSONL 批处理（≤8 段且 ≤4000 字/请求，2 路并发）+ 兜底按行回填
- 本地翻译缓存（IndexedDB，页内重复段落只请求一次）+ 成本/进度 HUD + 每日用量（保留 30 天）
- 请求超时保护（整页 60s / 划词 30s），卡住不会无限转圈；单段失败不拖垮整页
- **划词/选段翻译**：选中文字出现「译」按钮→ 卡片流式译文 + 一键复制；Mac `⌘⇧E` / Windows `Ctrl+Shift+E` 直接翻译
- **X 推文翻译**：X 时间线只翻推文正文和个人简介，不碰按钮/导航
- 快捷键：Mac `⌘⇧Y`，Windows `Alt+T`（可在 `chrome://extensions/shortcuts` 修改）
- 所有请求在 background service worker 发出：**不受页面 CORS 限制**，Key 不暴露给网页

## 划词翻译

1. 在任意网页用鼠标选中一个词、一句话或一段（≤3000 字符）
2. 选区下方会出现一个黑色 **「B · 译」** 小按钮
3. 点它，卡片会流式显示译文；卡片里可以 **复制**、点 `×` 或 `Esc` 关闭
4. 也可以选中后按 **`⌘⇧E`（Mac）/ `Ctrl+Shift+E`（Windows）**，跳过按钮直接出卡片
5. 设置 → 阅读体验 → **划词翻译** 可以关闭这个功能

说明：当前只支持页面正文选区；`input` / `textarea` / `contenteditable` 里的选区暂不触发。

## 正文优先与阅读模式

- 通用网页优先在 `main` / `article` / 常见正文容器里抽取；没有再用整页
- `nav`、`aside`、`[role=navigation]`、`[role=complementary]`、页脚默认跳过
- Notion：`.notion-page-content` + `[data-block-id]`
- 飞书文档 / Wiki：`.bear-web-x-container` 滚动容器 + `.ace-line` 文本行（虚拟滚动，只翻当前渲染的行）
- Confluence：`#main-content` / `.wiki-content`
- **中文 → 英文** 也支持：源文本不再只接受拉丁字母
- **仅译文**会隐藏原文段落（`p/h1-h4/blockquote/...`），列表项和表格单元格仍保留原文，避免把译文一起隐藏
- Google Docs 正文是 canvas，v1 不支持；PDF 用自带的阅读器打开

## X / Twitter 专项

在 `x.com` / `twitter.com` 上，扩展会自动切到 X 适配器，不会像通用网页那样去翻按钮、导航和侧栏。

- **只翻推文正文**（`[data-testid="tweetText"]`）和**个人简介**（`UserDescription`）
- 译文紧凑地插在推文文字下方，读取推文正文的**计算颜色和字体**；切换 X 深色/浅色主题会自动刷新
- **虚拟列表**：滚动加载的新推文会自动补翻（500ms 防抖）
- **文本变化**：推文被编辑、展开「Show more」后，会移除旧译文并重翻
- 引用推文会单独翻译；译文不会放进链接里，避免误点
- 划词翻译在 X 上同样可用

使用：打开 X → 按 `⌘⇧Y` / `Alt+T` → 滚动时间线。当前不翻译趋势、按钮、编辑器和 X 长文（Article）正文。

## PDF 双语阅读器

扩展内置 `pdf-reader.html`：

- 从 popup 点「PDF 阅读器」打开；如果当前标签页是 PDF，会自动带入该 PDF URL（含 Chrome PDF viewer、无 `.pdf` 后缀的下载链接）
- 拖入 PDF、选择文件，或粘贴 PDF 链接
- 左侧 PDF 页面，右侧按页提取的段落译文
- 翻页可自动翻译；调用当前设置里的模型（本地 Hy-MT3 成本 0）
- 文字版 PDF 直接提取文字；**扫描件/图片 PDF 可点「OCR 本页」**，用本地 Tesseract 识别后再翻译
- OCR 首次加载约 11MB，支持英文 + 简体中文；识别质量取决于扫描分辨率
- `vendor/tesseract/` 里两个 `.min.js` 去掉了库自带的 jsdelivr 默认地址（共 3 处字符串）：引擎、核心和语言包都由 `pdf-reader.js` 指向扩展内的文件，扩展不加载任何远程代码。升级 Tesseract 时要重做这一步
- OCR 页面左侧仍是原图，右侧是识别出的段落，不能像文字版 PDF 一样在左侧划词
- PDF 页面上有透明文本层，可直接在左侧选词/选段；选中后右侧按选区起点/终点所在段落高亮（拖到段末时鼠标未松开就已收在段内，不会扩到下一段），并可点浮层「译」做划词翻译
- 右侧原文/译文使用暖色选区，避免蓝色选区盖住暗色文字

PDF.js 使用本地打包的 `vendor/pdfjs`，不依赖外部 CDN。

## 本地模型

设置页「选择翻译引擎 → 本地模型」支持任何兼容 OpenAI 接口的本地服务（Ollama、LM Studio、llama.cpp 等）：

1. 启动本地服务，填入地址（页面上有三个常用默认端口可以直接点）
2. 点「检测模型」，从列表里选一个
3. 按模型选「翻译专用模型」（Hy-MT、TranslateGemma）或「通用模型」（Qwen、Llama 等聊天模型），两者只是提示词不同

- 还没有模型时，用 Ollama 的例子：`ollama pull hf.co/tencent/Hy-MT2-1.8B-GGUF:Q4_K_M` 或 `ollama pull MedAIBase/TranslateGemma:12b`
- Ollama 默认不接受浏览器扩展的请求，需要设置环境变量 `OLLAMA_ORIGINS=chrome-extension://*` 后重启
- 扩展会按段翻译；本地不计费，HUD 成本为 0

## Qwen-MT 的 Base URL 必须配对

| Key 来源 | 选哪个预设 | Base URL |
|---|---|---|
| 千问AI平台（中国，`sk-ws-...`） | Qwen-MT · 千问AI平台（中国） | `https://maas.qianwenaiapi.com/compatible-mode/v1` |
| 阿里云百炼（`sk-...`） | Qwen-MT · 阿里云北京 | `https://dashscope.aliyuncs.com/compatible-mode/v1` |
| QwenCloud（国际） | Qwen-MT · QwenCloud 国际 | `https://ap-southeast-1.maas.qwencloudapi.com/compatible-mode/v1` |

注意：

- **千问AI平台的域名是 `maas.qianwenaiapi.com`（有 `api`）**，不是 `maas.qianwenai.com`；后者不存在，会报网络失败。
- `sk-ws-` 前缀在中国平台和国际平台都可能出现，**不能只看前缀**，以控制台给的 Base URL 为准。
- 配错端点通常得到 401；域名写错得到网络失败。QwenCloud 的 `sk-sp-` Token Plan Key 不能用于本扩展。

## 文件

| 文件 | 作用 |
|---|---|
| `manifest.json` | MV3 声明：权限、content script、popup、options、快捷键 |
| `background.js` | 模型适配（Qwen-MT / OpenAI-compatible / Anthropic）、SSE 流式、缓存、用量、成本、划词翻译 |
| `content.js` | 段落抽取、Shadow DOM 译文注入、流式渲染、悬停模式、划词卡片、HUD、动态内容 |
| `popup.html/js` | 当前页翻译开关、目标语言、模式、本次成本 |
| `options.html/js` | 引擎选择、服务商预设、测试连接、划词开关、用量 |
| `ui.css` | popup 与 options 共用样式 |
| `icons/` | 16/32/48/128 图标 |

## 架构

```
popup / 快捷键
      │ chrome.tabs.sendMessage
      ▼
content.js ── Port ──► background.js ── fetch ──► 模型厂商
  │ 抽取段落                 │ 适配器 / 缓存 / 用量
  │ Shadow DOM 渲染          │ SSE 解析
  └──────── seg/done ───────┘
```

关键决定：

- **content script 不发 API 请求**：MV3 下 content script 受页面 CORS 限制；background + `host_permissions` 可以直接跨域。
- **Shadow DOM 渲染译文**：不和站点 CSS 打架，也不被站点全局样式污染。
- **Port 流式**：一段译文到达就渲染，不等整页完成。
- **Qwen-MT 与通用模型分流**：Qwen-MT 不支持 system / 多轮 / JSONL，必须走 `translation_options`。

## 测试清单

- [ ] 打开英文文章，按快捷键（Mac `⌘⇧Y` / Win `Alt+T`）：段落下方出现中文，布局基本不变
- [ ] 再按一次：译文全部移除
- [ ] 切「悬浮」：译文默认隐藏，鼠标移到段落才出现
- [ ] 滚动到长文下方：新段落自动补翻
- [ ] 刷新同一页面再翻：HUD 显示缓存命中，成本明显下降
- [ ] 设置里「测试连接」：Qwen-MT 返回连接正常
- [ ] 改目标语言为 English，在中文页翻译：中文段落被跳过
- [ ] 断网/错 Key：页面顶部红色横幅 + HUD 给出 401/网络错误
- [ ] 选中一句话：出现「B · 译」按钮，点击后卡片流式出译文
- [ ] 卡片「复制」可用，`Esc` 关闭，按 `⌘⇧E` 可直接出卡片
- [ ] 设置里关闭「划词翻译」后，选中不再出现按钮
- [ ] 在 X 上翻译：只有推文/简介下方出现译文，导航和按钮不变
- [ ] 在 X 滚动加载新推文：自动补翻；展开「Show more」后译文更新
- [ ] 切「仅译文」：正文段落隐藏、只显示译文；切回对照后原文恢复
- [ ] 打开 Notion/飞书文档：只翻正文块，页面导航和编辑器不翻
- [ ] 中文文档目标语言选 English：正文能正常出英文，不报“没有找到段落”
- [ ] 打开带 `nav/aside` 的新闻页：导航和侧栏不出现译文

## 已知限制（v1 故意不做）

- 输入框、`textarea`、`contenteditable` 内的选中暂不触发划词
- X 趋势、按钮、编辑器、长文 Article 正文不翻
- Google Docs canvas 正文不支持；PDF 原生阅读器不支持，需自带 PDF 阅读器
- 「仅译文」对 `li/td/th` 仍保留原文，避免隐藏译文容器
- 没有站点规则 / 术语表 / 只翻指定区域
- 没有 Chrome Web Store 打包与自动更新；目前是 Load unpacked
- 成本是估算值，以厂商账单为准
- 视频字幕不在本产品内

## 翻译失败怎么排查

页面顶部会弹一条**红色横幅**，显示具体错误；设置页的「测试连接」也会给出状态码。对照下面处理：

| 提示 | 原因 | 处理 |
|---|---|---|
| `401` | Key 与 Base URL 不属于同一平台/地域 | 以控制台给的 Base URL 为准；中国平台是 `maas.qianwenaiapi.com` |
| `403` | 模型未开通 / 无权限 / 免费额度用尽 | 控制台开通 `qwen-mt-flash`，或换 Key |
| `404` | Base URL 或模型名不对 | 用预设自动带出的 Base URL；模型填 `qwen-mt-flash` |
| `429` | 请求太快（RPM/TPM）或余额/免费额度不足 | 等几秒再试；扩展已把 Qwen-MT 3–5 段合并并自动退避重试 |
| `网络失败` | 域名写错、代理、DNS、防火墙 | 检查 `maas.qianwenaiapi.com` 是否少了 `api`；确认能访问该域名 |
| `模型没有按约定返回 JSONL` | 选了一个不会按 JSONL 输出的模型 | 换 DeepSeek/GPT，或改用 Qwen-MT 预设 |
