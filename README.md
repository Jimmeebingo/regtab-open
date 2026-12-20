# RegTab

在本地把 Stata、Python statsmodels 和 R 的回归输出整理成可核对、可编辑的学术三线表，并导出 Word、PNG、LaTeX 或 Markdown。RegTab 不执行回归，也不会补造原文没有的统计量。

## 快速上手

1. 按下方说明启动 Web 版。第一次试用，可以点击页面上的「查看示例」，或选用仓库里的[示例输出](samples/)。
2. 粘贴完整的英文回归输出：Stata 单方程系数表、Python statsmodels 的回归摘要，或 R 的 `summary(lm/glm)` 输出。
3. 点击「解析并生成表格」，对照原文核对系数、标准误和 p 值，再导出所需格式。Web 版在浏览器内本地解析，无需上传回归数据。

## 三个入口

- **Web**：在仓库根目录运行 `python -m http.server 8931 --bind 127.0.0.1`，打开 http://127.0.0.1:8931/ 。Windows 也可运行 `run-regtab.cmd`。
- **Windows Desktop**：主应用的 Tauri 壳，位于 `desktop/`。
- **Windows 速贴板**：独立的 Tauri 悬浮窗，位于 `widget-app/`；其共用界面也可以打开 http://127.0.0.1:8931/widget/ 预览。

## 构建 Windows 应用

需要 Node.js、Rust MSVC 工具链、Visual Studio 的 C++ 生成工具、WebView2 和 Tauri 2 CLI（可用 `cargo install tauri-cli --version "^2" --locked` 安装）。从仓库根目录分别运行：

```powershell
node desktop/prepare.mjs
Push-Location desktop/src-tauri
cargo tauri build
Pop-Location

node widget-app/prepare.mjs
Push-Location widget-app/src-tauri
cargo tauri build
Pop-Location
```

每个安装程序在相应的 `src-tauri/target/release/bundle/` 中生成。仓库不包含预构建的安装程序。浏览器预览不代表 Windows 托盘、全局快捷键、系统剪贴板或拖动已经实机验证。

## 测试

本地服务器运行后，访问 `/tests/run-tests.html`。可用 Node.js 22+ 和 Chrome / Chromium 运行自动检查；如默认路径不匹配，设置 `CHROME_PATH` 指向浏览器。

```bash
node tools/run-tests-headless.mjs http://127.0.0.1:8931
node tools/widget-smoke.mjs http://127.0.0.1:8931
```

测试仅使用随库提供的脱敏示例。解析结果应保留原文精度；例如输出中的 `p = 0.000` 并不表示真实 p 值是零。

## 反馈问题

欢迎在 [GitHub Issues](https://github.com/Jimmeebingo/regtab-open/issues) 反馈。请注明使用的是 Web、桌面端还是速贴板，并附上复现步骤；如遇到解析异常，请使用脱敏示例，不要上传未公开数据。

## 贡献者和许可证

- [Jimmeebingo](https://github.com/Jimmeebingo)：项目维护。
- [GuoYi-da](https://github.com/GuoYi-da)：三线表编辑交互、空白启动及网页界面改进。
- [fuuuuukeee](https://github.com/fuuuuukeee)：网页入口与样式的早期贡献。

项目代码采用 [Apache-2.0](LICENSE)。第三方组件见 [THIRD-PARTY.md](THIRD-PARTY.md)。
