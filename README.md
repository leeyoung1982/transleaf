# Transleaf™

[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/abiajincbcgegmhoegdchjcbloigfbgd?label=Chrome%20Web%20Store&logo=googlechrome&logoColor=white&style=for-the-badge)](https://chromewebstore.google.com/detail/abiajincbcgegmhoegdchjcbloigfbgd)

AI translation for Chrome that works out of the box, with your own model when you want better quality: bilingual web pages, selection translation, X posts, and a bilingual PDF reader with OCR.

装上就能用的 AI 翻译扩展，也可以接入自己的模型获得更好的译文：网页双语对照、划词翻译、X 推文、PDF 双语阅读与扫描件 OCR。

- Default engine: Chrome's built-in on-device translation. Free, offline, no key (desktop Chrome 138+).
- Or connect your own: translation models (Qwen-MT, DeepL), general LLMs (OpenAI, DeepSeek, Gemini, Claude, any OpenAI-compatible service) or local models (Ollama, llama.cpp, LM Studio).
- Keys stay on your computer; requests go straight from the extension to the provider you choose.
- 默认引擎是 Chrome 内置的本机翻译：免费、离线、不需要 Key（电脑版 Chrome 138 及以上）。
- 也可以接入自己的模型：专用翻译模型、通用大模型、本地模型。Key 只保存在本机，请求由扩展直接发给你选择的服务商。

## Install / 安装

### Chrome Web Store（推荐 / Recommended）

- [Install from Chrome Web Store / 从 Chrome 应用商店安装](https://chromewebstore.google.com/detail/abiajincbcgegmhoegdchjcbloigfbgd)（支持桌面版 Chrome、Edge、Arc、Brave 等 Chromium 浏览器，自动更新 / Works on desktop Chrome, Edge, Arc, Brave, and other Chromium browsers with automatic updates）

### Load unpacked（手动加载 / Manual install）

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `extension/` folder.
3. Click the Transleaf icon → **Translate this page**. To use your own model, open the gear and pick an engine.

更多说明见 [extension/README.md](extension/README.md)。

## Development / 开发

No build step. The `qa/` folder holds headless-Chrome regression scripts; see [qa/README.md](qa/README.md).

---

Crafted by Butea Studio™.
