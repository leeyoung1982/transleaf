# Transleaf Privacy Policy

Last updated: 15 December 2026

Transleaf is a browser extension that translates web pages, selected text and PDF files using either Chrome's built-in on-device translation or a translation service that you choose and connect yourself. Butea Studio, the publisher, runs no server for Transleaf and receives none of your data.

## What Transleaf handles

| Data | Where it goes | Why |
|---|---|---|
| Text you ask to translate (page paragraphs, selected text, PDF text) | With Chrome's built-in translation: processed on your computer and not sent anywhere. With any other engine: sent directly from your browser to the translation service you selected | To produce the translation |
| Your API keys, if you add any | Stored on your computer in the browser's extension storage; sent only to the service it belongs to, as that service's authentication | To call the service on your behalf |
| Your settings (target language, display mode, sites set to auto-translate, service addresses) | Stored on your computer | To remember your preferences |
| Translation cache | Stored on your computer; entries unused for 90 days are deleted | So repeated text is not sent or billed twice |
| Usage estimates (daily counts and estimated cost) | Stored on your computer; the last 30 days are kept | To show "Today's usage" |

With a connected service, text is sent only when you start a translation, or on sites where you turned on automatic translation.

## Where translated text is sent

With Chrome's built-in translation, which is the default where the browser supports it, translation runs on your computer and the text is not sent anywhere. The language packs it needs are downloaded by Chrome from Google; Transleaf only tells Chrome which languages are needed.

With any other engine, text goes only to the service you configure. Depending on your choice this is Alibaba Cloud (Qwen-MT), DeepL, OpenRouter (Hy-MT), OpenAI, DeepSeek, Google (Gemini), Anthropic, or a server address you enter yourself, such as a model running on your own computer. Each service handles the text under its own terms and privacy policy. If you use a local model, the text does not leave your computer or network.

## What Transleaf does not do

- No analytics, tracking, advertising or telemetry.
- No account, and no data sent to Butea Studio.
- No sale or transfer of data to third parties, other than sending text to the translation service you chose.
- No reading of pages beyond what is needed to find and translate their text.
- No remotely hosted code: everything the extension runs is in the installed package. PDF rendering and OCR happen on your computer.

## Permissions

- **storage**: saves your settings, any API keys, cache and usage estimates on your computer.
- **Access to all websites**: needed to read and translate text on whichever page you choose, and to reach the translation service address you configure.

## Your control

- Remove saved keys at any time: Settings → Advanced → Backup and reset → Clear the saved key.
- "Export settings" writes a file that includes your API keys; keep that file private.
- Uninstalling the extension deletes everything it stored.

## Changes and contact

Changes to this policy are published in this file. For questions, open an issue in this repository.

---

# Transleaf 隐私政策

最后更新：2026 年 12 月 15 日

Transleaf 是一个浏览器扩展，使用 Chrome 内置的本机翻译，或你自己选择并连接的翻译服务，来翻译网页、选中的文字和 PDF 文件。发布方 Butea Studio 没有为 Transleaf 运行任何服务器，也不会收到你的任何数据。

## Transleaf 处理哪些数据

| 数据 | 去向 | 用途 |
|---|---|---|
| 你要求翻译的文字（网页段落、选中的文字、PDF 文字） | 使用 Chrome 内置翻译时：在本机处理，不发往任何地方。使用其他引擎时：由浏览器直接发给你选择的翻译服务 | 生成译文 |
| 你的 API Key（如果你填了） | 保存在本机的扩展存储里；只作为身份凭证发给它所属的服务 | 代你调用该服务 |
| 你的设置（目标语言、显示方式、自动翻译的网站、服务地址） | 保存在本机 | 记住你的偏好 |
| 翻译缓存 | 保存在本机；90 天没用到的条目会被删除 | 相同的文字不重复发送、不重复计费 |
| 用量估算（每日次数与估算费用） | 保存在本机；保留最近 30 天 | 显示"今日用量" |

使用联网的翻译服务时，只有在你发起翻译时，或在你开启了自动翻译的网站上，文字才会被发送。

## 文字会发到哪里

使用 Chrome 内置翻译时（浏览器支持的情况下它是默认引擎），翻译在你的电脑上完成，文字不会发往任何地方。它需要的语言包由 Chrome 从 Google 下载；Transleaf 只是告诉 Chrome 需要哪些语言。

使用其他引擎时，文字只发给你配置的服务。按你的选择，可能是阿里云（Qwen-MT）、DeepL、OpenRouter（Hy-MT）、OpenAI、DeepSeek、Google（Gemini）、Anthropic，或你自己填写的服务地址（例如运行在你电脑上的模型）。各服务按其自己的条款和隐私政策处理这些文字。使用本地模型时，文字不会离开你的电脑或网络。

## Transleaf 不做的事

- 没有统计、跟踪、广告或遥测。
- 不需要账号，不向 Butea Studio 发送任何数据。
- 不出售、不向第三方转移数据；唯一的对外发送是把文字发给你选择的翻译服务。
- 除了找到并翻译页面上的文字，不读取页面的其他内容。
- 不加载远程代码：扩展运行的全部代码都在安装包内。PDF 渲染和 OCR 都在本机完成。

## 权限说明

- **storage**：在本机保存设置、API Key、缓存和用量估算。
- **访问所有网站**：用于读取并翻译你选择的任意页面上的文字，以及连接你配置的翻译服务地址。

## 你的控制权

- 随时清除已保存的 Key：设置 → 高级设置 → 备份与清除 → 清除本机保存的 Key。
- "导出设置"生成的文件里包含你的 API Key，请妥善保管。
- 卸载扩展会删除它保存的全部内容。

## 变更与联系

本政策的变更会发布在本文件中。如有疑问，请在本仓库提交 issue。
