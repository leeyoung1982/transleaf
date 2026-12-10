# Transleaf

Bring-your-own-key AI translation for Chrome: bilingual web pages, selection translation, X posts, and a bilingual PDF reader with OCR.

用你自己的 API Key 的 AI 翻译扩展：网页双语对照、划词翻译、X 推文、PDF 双语阅读与扫描件 OCR。

- Your key stays on your computer; requests go straight from the extension to the provider you choose.
- Works with dedicated translation models (Qwen-MT), general LLMs (OpenAI, DeepSeek, Gemini, Claude) and local models (Ollama, llama.cpp, LM Studio).
- Key 只保存在本机，请求由扩展直接发给你选择的服务商；支持翻译专用模型、通用大模型和本地模型。

## Install / 安装

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `extension/` folder.
3. Click the Transleaf icon → gear → connect a translation service.

更多说明见 [extension/README.md](extension/README.md)。

## Development / 开发

No build step. The `qa/` folder holds headless-Chrome regression scripts; see [qa/README.md](qa/README.md).

---

Crafted by Butea Studio.
