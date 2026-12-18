# MolDesign 分子设计

**MolDesign 1.12.4** 是一个二维分子结构编辑器，提供 Windows 桌面版和浏览器版。你可以绘制结构式、整理反应图、计算分子属性，并用本地数据预测 ¹H 和 ¹³C NMR 谱。

MolDesign is a 2D chemical structure editor for Windows and the web. It supports reaction drawings, molecular properties, offline NMR prediction, TLC plates and laboratory glassware.

**项目作者** [He-man (@hemanruc)](https://github.com/hemanruc) · **项目组织** [MolScienceX](https://github.com/MolScienceX) · [问题反馈](https://github.com/MolScienceX/MolDesign/issues)

## 下载 Windows 版

[下载 MolDesign 1.12.4 安装程序（Windows x64）](https://github.com/MolScienceX/MolDesign/releases/download/v1.12.4/MolDesign-1.12.4-x64.exe) · [SHA-256 校验文件](https://github.com/MolScienceX/MolDesign/releases/download/v1.12.4/MolDesign-1.12.4-x64.exe.sha256) · [所有版本](https://github.com/MolScienceX/MolDesign/releases)

下载后可在文件所在目录打开 PowerShell，运行以下命令，将结果与同一版本的校验文件对照。

```powershell
Get-FileHash .\MolDesign-1.12.4-x64.exe -Algorithm SHA256
```

## 从源码运行

在已安装 Git、Node.js 24.20.0 或更高版本和 npm 的环境中执行以下命令。首次安装依赖需要访问 npm 和 Electron 下载源。

```sh
git clone https://github.com/MolScienceX/MolDesign.git
cd MolDesign
npm ci
npm run dev:web
```

用浏览器打开终端打印的本机地址。要启动桌面开发版，运行 `npm run dev`。Windows 桌面版提供 Office 嵌入对象编辑，浏览器版使用本地文件选择和下载。

## 试一张图

1. 用苯环模板在空白画布上放置一个苯环。框选整个环，在“分析”菜单查看基本属性，分子式应为 C₆H₆。
2. 点击薄层色谱板图标，在空白处拖出一块板。上下拖动一列的黑点可读取 Rf。长按图标可打开实验器材选项。
3. 保存为 [`.mold`](FORMAT-MOLD.md) 后重新打开，继续编辑分子、斑点和器材。要把图放入文档，可导出 SVG 或 PNG。

## 构建和检查

| 命令 | 用途 |
| --- | --- |
| `npm run typecheck`、`npm run typecheck:core`、`npm run lint` | 检查类型及代码规范 |
| `npm run test:unit -- --maxWorkers=2` | 运行单元与契约测试 |
| `npm run build:web` | 生成静态站点 `dist-web/` |
| `npm run build` | 校验原生组件，编译 Electron 桌面程序 |
| `npm run check:licenses`、`npm run check:package` | 检查许可与安装资源 |
| `npm run dist` | 在 Windows x64 上生成 NSIS 安装包，位于 `release/` |

首次在 Windows 打包前，请执行 `node node_modules/electron/install.js`，将锁定版本的 Electron 运行时准备到 `node_modules/electron/dist/`。随后执行 `npm run dist`。

运行浏览器端回归前先执行 `npx playwright install chromium`，再运行 `npm run test:e2e:web:prod`。部分桌面用例会调用系统剪贴板或 Office。请使用独立测试会话和空白文档。

## 源码导航

| 目录 | 内容 |
| --- | --- |
| [packages/core](packages/core) | 共用编辑界面、分子服务、持久化及图形导出 |
| [shells/web](shells/web) · [shells/electron](shells/electron) | Web 和桌面平台实现 |
| [packages/plugin-sdk](packages/plugin-sdk) | 插件类型、清单与 API 契约 |
| [shared](shared) | 跨平台类型、模板与中英文文案 |
| [native](native) · [resources](resources) | Windows Office 助手及 OLE 源码、构建脚本和校验资源 |
| [tests](tests) | 单元、契约、端到端及原生测试 |

### Windows 原生组件

仓库包含可从源码构建的 C# Office 助手、Win32 和 x64 OLE 服务、配套原生测试工具及其预编译文件。安装包使用其中三个运行组件。执行 `npm run native:verify` 可检查源码记录、文件架构与 SHA-256。重新构建需要 Visual Studio 2022 的 MSVC、ATL、Windows SDK 及 .NET Framework C# 编译器。

`npm run native:rebuild-verify` 在临时目录重建并比较文件。编译工具链不同可能导致二进制哈希不同。`npm run native:rebuild` 会写入工作区的 `resources/`。原生代码修改后请同时核对源码、产物与运行行为。

## 贡献

欢迎通过 [Issues](https://github.com/MolScienceX/MolDesign/issues) 或 Pull Request 参与。请说明运行平台、重现步骤与预期结果，附上最小合成样本及相应测试。请勿上传未公开分子、私人文档、签名密钥或账户信息。

## 许可与署名

除单独注明的部分外，项目代码采用 [Apache License 2.0](LICENSE)，允许商业使用。再分发请遵守第 4 条，附带许可证，标注修改并保留适用声明。分发衍生作品时可将相关[项目署名](NOTICE)保留在随附的 NOTICE、源代码、文档或符合条件的界面中。名称及标志的使用见[品牌声明](build/BRAND_NOTICE.txt)。

- Ketcher、Indigo 等组件保留原许可。内置结构模板由 [Ketcher 模板提取脚本](scripts/extract-templates.mjs)生成。详见[第三方声明](build/THIRD_PARTY_NOTICES.txt)及 [Noto 字体许可](packages/core/src/assets/fonts/OFL.txt)。
- NMR 集成模块采用 [MIT](build/NMR-MIT.txt)。[核磁数据及来源](packages/core/src/public/nmr-data/README.md)由 [nmrshiftdb2 Database License](build/NMRShiftDB-DATA-LICENSE.txt) 单独许可，使用数据时请留意第 4.4、4.5 条。Contains information from nmrshiftdb2 (www.nmrshiftdb.org), made available under the nmrshiftdb2 Database License.
- 同位素数据见 [NIST 来源、修改说明与许可](packages/core/src/public/isotope-data/NIST-ISOTOPE-DATA-NOTICE.txt)。
