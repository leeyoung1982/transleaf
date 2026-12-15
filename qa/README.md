# qa · 网页端功能回归脚本

用**本地假模型 + chrome API 桩**跑真实的 `extension/content.js`，不需要 API Key、不联网。
覆盖：段落采集与对齐、覆盖度（含 div 布局兜底）、模式切换、动态内容、还原、报错提示、划词流程、长页面采集耗时。

## 跑法

```bash
cd qa
node mock.mjs &          # 假模型 + 测试页（127.0.0.1:8787）
node run-page.mjs        # 整页翻译 / 模式 / 动态 / 还原 / HUD 进度 / 报错
node run-selection.mjs   # 划词胶囊 / 卡片 / 滚动跟随 / Esc
node run-edge.mjs        # div 布局、长段落分块、乱序返回拼装、重复开关、仅译文列表
node run-table.mjs       # 表格：单元格插图解、布局不变形、仅译文、还原
node run-cache.mjs       # 缓存淘汰：TTL / 超额裁剪 / 保留最新
node run-fallback.mjs    # 备选模型：主挂接管 / 主正常不打扰 / 双挂报错 / 划词 reset
node run-options.mjs     # 设置页：备选面板回填、切服务商套预设、保存落盘、本地在线探测
node run-popup.mjs       # 弹窗：模型下拉、主备互换
node run-theme.mjs       # 译文配色：浅色页 / 深色页
node run-editor.mjs      # 编辑器页（SilverBullet/CodeMirror）：可划词、整页给提示
node run-exp.mjs         # 体验收尾：页内去重 / 请求超时 / 单段失败不中断
node run-builtin.mjs     # 引擎：Chrome 内置翻译（跳过/缺语言包/备选接管）、DeepL、Hy-MT 云端
node run-engines-ui.mjs  # 设置页四张引擎卡片、语言包下载、各服务 Key 分开记；弹窗内置引擎与下载
node perf.mjs            # 600 块页面采集耗时
node perf-heavy.mjs      # 2401 块 / 15k 节点长页面采集耗时
```

脚本用的是本机 `/Applications/Google Chrome.app`（headless）。端口可用 `QA_PORT` 覆盖。

## 测试页

| URL | 用途 |
|---|---|
| `/article` | 常规文章：标题、段落、列表、引用、代码块、中英混排、延迟插入的动态段落 |
| `/divs` | 无 `<p>` 的 div 布局 + 一段 5579 字符长文 |
| `/table` | 表格页（th/td/colspan 场景），验证仅译文模式的包裹层不破坏布局 |
| `/big` | 300 段 + 300 div，用来量提取耗时 |
| `/heavy` | 2401 块 / 15k 节点，近似真实站点的嵌套 div/span 长页面 |
| `/dark` | 深色背景页（测译文配色） |
| `/editor` | CodeMirror/SilverBullet 形态的编辑器页 |
| `/x` | 伪装 X 时间线（测长推文分块） |
| `/x-article` | X 文章页 + 侧栏发帖框（测编辑器误判） |

## 注意

- `stub.js` 里的 `chrome.storage.local.get` 返回固定设置，`chrome.runtime.connect` 返回一个按 `texts` 逐条回 `seg`/`done` 的假 port。
- 真实网络/缓存/批量协议在 `background.js` 里，这套脚本**不覆盖**；改动那边要另外测。
- 每个脚本会写 `prof/`（Chrome profile）和若干 png，已在 `.gitignore` 里排除。
