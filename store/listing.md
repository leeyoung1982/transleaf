# Chrome Web Store listing

Text to paste into the developer dashboard. Not shipped in the extension package.

## Category

Tools (or Productivity → Tools, depending on the dashboard's current list)

## Detailed description — English

Transleaf translates the web with the AI service you choose. Bring your own API key, or run a model on your own computer. There is no account, no subscription and no middle server: text goes straight from your browser to your provider.

WHAT IT DOES
• Bilingual pages: the translation appears under each paragraph, so you can read both. Switch to translation-only or hover-to-reveal at any time.
• Selection translation: select text and click the leaf button. Pick a different target language right in the card when you need one.
• X (Twitter) posts, tables and long articles are handled paragraph by paragraph.
• PDF reader: open a PDF and read it side by side with its translation. Scanned pages can be recognised with built-in OCR (English and Simplified Chinese).
• Per-site auto-translate for the sites you always read in another language.
• 20 target languages, any source language. Interface in 10 languages.

CHOOSE YOUR ENGINE
• Translation-specific models: Qwen-MT is cheap and fast; a long article usually costs a fraction of a cent.
• General LLMs: OpenAI, DeepSeek, Gemini, Claude, if you already have a key.
• Local models: Ollama, llama.cpp or LM Studio. Free, and nothing leaves your computer.
• Optional backup service that takes over automatically when the main one fails.

PRIVATE BY DESIGN
• Your key is stored only on your computer.
• No analytics, no tracking, no ads.
• Repeated text is cached locally, so it is never sent or billed twice.
• Open source under the MIT licence.

GETTING STARTED
Install, open Settings, pick one of the three paths and paste a key (or point to your local model). Then click the Transleaf icon and choose “Translate this page”, or press Alt+T (Ctrl+Shift+Y on Mac).

## Detailed description — 简体中文

Transleaf 用你自己选择的 AI 服务翻译网页。填入自己的 API Key，或者直接用电脑上的本地模型。不需要账号，没有订阅，也没有中转服务器：文字由浏览器直接发给你选的服务商。

功能
• 双语对照：译文显示在每段原文下方，两种语言一起读。也可以随时切换成只看译文，或鼠标悬停时才显示。
• 划词翻译：选中文字，点叶子按钮即可。需要时可以在卡片里临时换一种目标语言。
• X（推特）推文、表格、长文章都按段落处理。
• PDF 阅读器：打开 PDF，原文和译文左右对照。扫描件可以用内置 OCR 识别（英文、简体中文）。
• 可以为常看的网站单独开启自动翻译。
• 20 种目标语言，原文可以是任意语言；界面支持 10 种语言。

翻译引擎任选
• 翻译专用模型：Qwen-MT 便宜、快，一篇长文章通常不到一分钱。
• 通用大模型：OpenAI、DeepSeek、Gemini、Claude，已经有 Key 就能用。
• 本地模型：Ollama、llama.cpp、LM Studio。免费，内容不出本机。
• 可以设置备用服务，主服务出错时自动接替。

隐私
• Key 只保存在你的电脑上。
• 没有统计、没有跟踪、没有广告。
• 翻译过的文字缓存在本机，不会重复发送，也不会重复计费。
• 以 MIT 协议开源。

开始使用
安装后打开设置，三条路径任选一条，粘贴 Key（或填本地模型地址），然后在任意网页点 Transleaf 图标，选「翻译本页」，或按 Alt+T（Mac 为 Ctrl+Shift+Y）。

## Privacy tab

**Single purpose**
Translate web pages, selected text and PDF files into the user's chosen language, using a translation service the user configures.

**Permission justification: storage**
Stores the user's settings, their API key for the translation service, a local translation cache and local usage estimates. All of it stays on the user's device.

**Host permission justification: <all_urls>**
The extension's purpose is to translate whatever page the user is reading, so the content script must be able to read and annotate text on any site. The same permission lets the background service worker send that text to the translation endpoint the user configures, which can be any address, including a model server on the user's own machine or network.

**Remote code**
No. All JavaScript and WebAssembly (pdf.js, Tesseract) is bundled in the package.

**Data usage**
- Website content: yes. Text of the page or selection is sent to the translation service the user selected, only to perform the translation.
- Authentication information: yes. The user's API key is stored locally and sent only to the service it belongs to.
- All other categories: no.
- Certify: data is not sold, not used for purposes unrelated to the single purpose, not used for creditworthiness or lending.

**Privacy policy URL**
The public URL of PRIVACY.md in the GitHub repository.

## Test instructions for reviewers

The extension needs a translation service before it can translate.

Note for us, not for the form: reviewers are mostly outside mainland China, so the test key must work from overseas (QwenCloud International, OpenAI or DeepSeek), be spend-capped, and be revoked after approval. Screenshots and the promo tile must be JPG or 24-bit PNG without an alpha channel.

1. After installation the Settings page opens. Under "Connect a translation service" keep "Translation model" selected.
2. Paste this test key and click "Save and test": [paste a temporary, spend-capped key here before submitting]
3. Open any English article, click the extension icon and choose "Translate this page" (shortcut: Alt+T, or Ctrl+Shift+Y on Mac). Translations appear under each paragraph.
4. Select a sentence and click the leaf button to see selection translation.
5. Extension icon → "Translate a PDF" opens the bilingual PDF reader.
