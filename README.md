[![分子设计 MolDesign · 让分子设计触手可及。Molecular Design at Your Fingertips.](.github/readme/moldesign.png)](https://des.molscience.org/)

<p align="center">
  <strong>与 Office、WPS 兼容、能本地预测核磁图谱的桌面版开源化学绘图软件</strong><br>
  Open-source chemical drawing with Office/WPS integration and offline NMR prediction.
</p>

<p align="center">
  <strong><a href="https://github.com/MolScienceX/MolDesign/releases/download/v1.12.8/MolDesign-1.12.8-x64.exe">下载 MolDesign 1.12.8</a></strong> · Windows x64 稳定版<br>
  Linux x64 试用版 · <a href="https://github.com/MolScienceX/MolDesign/releases/download/v1.12.8/moldesign_1.12.8_amd64.deb">Debian / Ubuntu (.deb)</a> · <a href="https://github.com/MolScienceX/MolDesign/releases/download/v1.12.8/MolDesign-1.12.8-linux-x64.tar.gz">压缩包 (.tar.gz)</a><br>
  <a href="https://des.molscience.org/">官网</a> · <a href="https://des.molscience.org/features">十一段操作实录</a> · <a href="https://github.com/MolScienceX/MolDesign/releases">所有版本</a> · <a href="#version-history">版本沿革</a> · <a href="https://github.com/MolScienceX/MolDesign/issues">反馈</a> · <a href="https://des.molscience.org/en/">English</a>
</p>

<p align="center">
  <strong><a href="website/guide/pdf/MolDesign-使用手册.pdf">中文使用指南 · PDF</a></strong> · <a href="website/guide/pdf/MolDesign-User-Guide.pdf">English user guide · PDF</a> · <strong><a href="website/FAQ.md">常见问题 / FAQ</a></strong> · <a href="website/README.md">练习文件</a>
</p>

## 课件里的结构式，还能改吗？

在 PowerPoint 里双击非那西丁的结构式，删掉乙氧基末端的一个碳，就能把 **–OCH₂CH₃** 改成 **–OCH₃**。保存后，幻灯片会显示修改后的结构。

<p align="center">
  <a href="https://des.molscience.org/media/zh/office.mp4"><img src=".github/readme/powerpoint.gif" width="660" alt="PowerPoint 实录：双击非那西丁，去掉乙氧基末端的碳，保存并重开课件"></a>
</p>

1. 在 MolDesign 桌面版中选中结构式，复制到 **Word、PowerPoint、WPS 文字或 WPS 演示**。
2. 粘贴时保留 **MolDesign 嵌入对象**。粘贴成图片后就无法双击编辑。
3. 双击对象，修改后关闭编辑窗口，选择「保存全部」。保存文档，重新打开后仍可继续编辑。

## 一个峰，对应哪些氢？

在本机预测 **¹H 和 ¹³C 核磁共振谱**，无需上传结构。鼠标指向谱峰，对应的原子就会高亮。

<p align="center">
  <a href="https://des.molscience.org/media/zh/nmr.mp4"><img src=".github/readme/nmr.gif" width="600" alt="苯乙醚的预测氢谱：指向不同谱峰，甲基、亚甲基和芳环上的氢依次高亮"></a>
</p>

苯乙醚的预测氢谱中，**1.280 ppm** 对应末端甲基，**4.050 ppm** 对应邻氧亚甲基。请结合实验谱图确认归属。

## 再试九个例子

| 操作实录 | 在 MolDesign 里试一试 |
| --- | --- |
| [反应式填色](https://des.molscience.org/features#color) | 画出苯甲醇氧化为苯甲醛的反应，给两侧保留的苯环填色，对照侧链的变化。 |
| [薄层色谱](https://des.molscience.org/features#tlc) | 拖出一块 TLC 板，给泳道写上样品名。上下移动斑点，查看比移值 Rf 随之变化。 |
| [同位素分布](https://des.molscience.org/features#isotopes) | 在「基本属性」里比较氯苯和溴苯。把氯换成溴，两根主峰的强度比从约 3∶1 变为接近 1∶1。 |
| [ChemDraw](https://des.molscience.org/features#chemdraw) | 打开 CDX 或 CDXML 文件，给阿司匹林的苯环加上氟取代基，再另存。转换后请核对复杂排版和特殊标记。 |
| [结构透视](https://des.molscience.org/features#perspective) | 选中蒽的三个稠合环，调整 X、Y 轴倾角，观察二维投影的变化。 |
| [实验仪器](https://des.molscience.org/features#equipment) | 长按 TLC 图标，选取烧瓶、冷凝管等器材，拼出实验装置。 |
| [分子模板](https://des.molscience.org/features#templates) | 单击 SL，从 25 类、399 个内置结构中选取咖啡因，放到画布上继续编辑。 |
| [快捷键](https://des.molscience.org/features#keys) | 查看和调整常用命令的快捷键。 |
| [插件管理](https://des.molscience.org/features#plugins) | 管理随附的 MolSpect-NMR-offline 插件，离线预测氢谱和碳谱。 |

保存为 [`.mold`](FORMAT-MOLD.md) 后，分子、斑点和器材都能继续编辑。需要插图时可导出 SVG 或 PNG。

## 下载与安装

**Windows x64 稳定版**适用于 Windows 10 / 11。下载页首的安装程序，核对 SHA-256，保存工作并关闭 Office 和 WPS 后运行。本版安装程序未签名，Windows 可能提示未知发布者。

**Linux x64 试用版**提供 .deb 和 .tar.gz 两种格式。只需下载其中一种，对照 [SHA256SUMS](https://github.com/MolScienceX/MolDesign/releases/download/v1.12.8/SHA256SUMS) 核验。Linux 不支持 Windows Office 嵌入编辑或 Windows 自动更新。多用户共用安装目录和插件可用性等限制见 [1.12.8 发布说明](https://github.com/MolScienceX/MolDesign/releases/tag/v1.12.8)。

<details>
<summary>核对 GitHub 安装包的 SHA-256</summary>

下载 [1.12.8 校验文件](https://github.com/MolScienceX/MolDesign/releases/download/v1.12.8/MolDesign-1.12.8-x64.exe.sha256)，在安装包所在目录打开 PowerShell，将以下命令的结果与校验文件对照。

```powershell
Get-FileHash .\MolDesign-1.12.8-x64.exe -Algorithm SHA256
```

</details>

## 使用指南与常见问题

第一次画结构式，可以先打开[苯酚练习文件](website/guide/examples/01-苯酚.mold)，对照[中文手册](website/guide/pdf/MolDesign-使用手册.pdf)第 8–10 页，试着画出苯环、接上羟基，再保存重开。

| 想了解什么 | 去哪里看 |
| --- | --- |
| 安装时权限不足、模板在哪里、常用快捷键、粘贴后无法编辑 | [常见问题 / FAQ](website/FAQ.md) |
| 在 Word、PowerPoint 或 WPS 里继续编辑分子 | [中文手册](website/guide/pdf/MolDesign-使用手册.pdf)第 18 页起 · [非那西丁示例](website/guide/examples/10-非那西丁.mold) |
| 跟着手册练习绘图、色谱和文件交换 | [中文练习文件](website/guide/examples) · [English user guide](website/guide/pdf/MolDesign-User-Guide.pdf) · [Practice files](website/guide/en/examples) |

<a id="version-history"></a>

## 版本沿革（Version History）

### 第三阶段 · 功能完善与开源发布

[1.12.4](https://github.com/MolScienceX/MolDesign/releases/tag/v1.12.4) 首次公开源码和 Windows 安装包。**1.12.6 和 1.12.8** 是这一阶段的两次 Windows 稳定版发布，1.12.8 也是 1.0 阶段的最后一个稳定版。Linux 从 1.12.8 开始提供试用版。

| 版本 | 定位 | 主要变化 |
| --- | --- | --- |
| [**1.12.8**](https://github.com/MolScienceX/MolDesign/releases/tag/v1.12.8) | 第二个公开稳定版（Windows） | 推出首个官方离线核磁插件 MolSpect-NMR-offline 和插件管理功能。绘图快捷键可自定义，模板扩充到 25 类、399 个结构。首次提供 Linux x64 试用包。 |
| 1.12.7 | 内部试用 | 改进复杂图稿在 Office 中重新编辑时的数据保留，防止另存为覆盖其他已打开的图稿。完善草稿恢复和核磁计算重试。 |
| [**1.12.6**](https://github.com/MolScienceX/MolDesign/releases/tag/v1.12.6) | 首个公开稳定版（Windows） | 修复 PowerPoint 重开后再次编辑分子仍显示旧预览的问题，消除安装时重复选择语言的提示。此版成为后续回归测试基准。 |
| [1.12.5](https://github.com/MolScienceX/MolDesign/releases/tag/v1.12.5) | 公开试用 | 完善环填色、选区高亮和模板排版，实验仪器增至 30 件，改进 ChemDraw 文件读取。 |
| [1.12.4](https://github.com/MolScienceX/MolDesign/releases/tag/v1.12.4) | 首个开源公开版 | 采用 Apache License 2.0，公开项目源码和 Windows 安装包，支持在画布上直接绘制薄层色谱板。 |
| 1.12.3 | 内部测试 | 修复 PowerPoint 粘贴产生空文本框、首次编辑后对象尺寸变化的问题。 |
| 1.12.2 系列 | 内部测试 | 消除 Office 回写后的横线和异常边框，修正 WPS 文字中行内对象被压缩的问题。 |
| 1.12.1 | 内部测试 | 改进 Word、PowerPoint 和 WPS 中的可编辑对象粘贴，减少结构改变后预览被裁切的情况。 |
| 1.12.0 | 内部测试 | 完善薄层色谱板、实验仪器、同位素分析和独立核磁结果窗。 |

<details>
<summary><strong>第二阶段 · 软件框架与专业绘图功能（1.0.0–1.11.0）</strong></summary>

| 版本 | 主要变化 |
| --- | --- |
| 1.11.0 | 内部双机试用版。区分复制选区与复制整张画布，复制超过 999 个原子的结构时，MOL 和 SDF 使用 V3000 格式。 |
| 1.10.x | 完善多文档打开、保存与撤销，升级绘图引擎，支持撤销清空画布的操作。 |
| 1.9.0 | 收紧文件访问和 Office 插入权限，修正矢量图导出尺寸随画布缩放变化的问题，建立插件接口与权限检查。 |
| 1.8.x | 模板库支持中文名、跨分类搜索和最近使用。增加反应箭头类型、括号旋转和原子标签直接编辑，可同时查看氢谱和碳谱、导出谱图和复制峰表。 |
| 1.7.x | 将核磁预测移至后台线程，改进标签切换、光标位置粘贴、网格同步和画布缩放。 |
| **1.6.0** | 将绘图内核与桌面环境分开，Windows 桌面版与 Web 版开始共享绘图核心。 |
| **1.5.0** | 引入本地 ¹H 和 ¹³C 核磁预测，显示化学位移和预测可靠性，支持谱峰与原子联动。 |
| 1.4.x | 统一结构与样式的撤销、重做顺序，完善图形对齐、分布和选区复制。 |
| 1.3.0 | 增加可折叠模板库、自定义模板和套索选择，完善周期表与绘图工具。 |
| 1.2.0 | 增加二维结构透视、画布内文字编辑、键加粗和括号绘制，改进 Office 中的尺寸与样式保留。 |
| 1.1.0 | 增加样式预设和右键菜单，支持计算分子式、平均分子量、单同位素质量和元素质量组成。 |
| **1.0.0** | 重整应用框架与中文界面。每份图稿使用独立标签和撤销历史，可保存颜色、高亮和样式，导出 SVG、PNG。 |

</details>

<details>
<summary><strong>第一阶段 · 原型开发与技术验证（0.1.0–0.9.1）</strong></summary>

| 版本 | 主要变化 |
| --- | --- |
| 0.9.1 | 修复 PowerPoint 普通粘贴出现结构文本的问题，改进应用内粘贴。 |
| 0.9.0 | 将结构、预览图和通用化学格式数据保存到同一份 `.mold` 文档中，增加完整性检查和损坏恢复。 |
| 0.8.x | 统一「分子设计（MolDesign）」名称和中文工作区，增加对部分 KDX、INT 文件的只读导入支持。 |
| 0.7.1 | 加强 Office 编辑会话管理，保存失败时可回滚，取消编辑时保留原图。 |
| **0.7.0** | 支持在 Word 和 PowerPoint 中双击嵌入的分子对象，编辑后保存回原文档。 |
| 0.6.0 | 支持多格式复制、Office 矢量图粘贴及文档嵌入。 |
| 0.5.0 | 增加应用和文件图标、文件关联，改进启动时打开文档和保存失败后的重试。 |
| 0.4.1 | 增加 ChemDraw CDX、CDXML 格式支持，统一使用「打开」和「另存为」进行文件交换。 |
| 0.4.0 | 已能绘制分子结构，支持 MOL V2000/V3000、RXN、SMILES 和 SDF 的导入与导出。 |
| 0.3.0 | 完善中文菜单、最近文件和从系统打开文件的操作，同一应用窗口可接收新文件。 |
| 0.2.0 | 实现文档新建、打开、保存、另存为和未保存提醒，开始使用 `.mold` 文件。 |
| 0.1.x | 在 Windows 桌面原型中集成化学结构编辑器，实现基本绘图、中文界面和安装程序。 |

</details>

## 从源码运行

准备 Git、Node.js 24.20.0 或更高版本和 npm。首次安装依赖需要访问 npm 和 Electron 下载源。

```sh
git clone https://github.com/MolScienceX/MolDesign.git
cd MolDesign
npm ci
npm run dev:web
```

用浏览器打开终端打印的本机地址。要启动桌面开发版，运行 `npm run dev`。浏览器版使用本地文件选择和下载，Office 嵌入编辑由 Windows 桌面版提供。

<details>
<summary><strong>构建、测试与 Windows 原生组件</strong></summary>

| 命令 | 用途 |
| --- | --- |
| `npm run typecheck`、`npm run typecheck:core`、`npm run lint` | 检查类型及代码规范 |
| `npm run test:unit -- --maxWorkers=2` | 运行单元与契约测试 |
| `npm run build:web` | 生成静态站点 `dist-web/` |
| `npm run build` | 校验原生组件，编译 Electron 桌面程序 |
| `npm run check:licenses`、`npm run check:package` | 检查许可与安装资源 |
| `npm run dist` | 在 Windows x64 上生成 NSIS 安装包，位于 `release/` |
| `npm run dist:linux` | 在 Linux 或带 Ubuntu WSL 的 Windows 上生成 x64 试用包及校验文件，位于 `release/linux/` |

首次在 Windows 打包前，请执行 `node node_modules/electron/install.js`，将锁定版本的 Electron 运行时准备到 `node_modules/electron/dist/`。随后执行 `npm run dist`。

运行浏览器端回归前先执行 `npx playwright install chromium`，再运行 `npm run test:e2e:web:prod`。部分桌面用例会调用系统剪贴板或 Office。请使用独立测试会话和空白文档。

### Windows 原生组件

仓库包含可从源码构建的 C# Office 助手、Win32 和 x64 OLE 服务、配套原生测试工具及其预编译文件。安装包使用其中三个运行组件。执行 `npm run native:verify` 可检查源码记录、文件架构与 SHA-256。重新构建需要 Visual Studio 2022 的 MSVC、ATL、Windows SDK 及 .NET Framework C# 编译器。

`npm run native:rebuild-verify` 在临时目录重建并比较文件。编译工具链不同可能导致二进制哈希不同。`npm run native:rebuild` 会写入工作区的 `resources/`。原生代码修改后请同时核对源码、产物与运行行为。

</details>

<details>
<summary><strong>源码导航</strong></summary>

| 目录 | 内容 |
| --- | --- |
| [packages/core](packages/core) | 共用编辑界面、分子服务、持久化及图形导出 |
| [shells/web](shells/web) · [shells/electron](shells/electron) | Web 和桌面平台实现 |
| [packages/plugin-sdk](packages/plugin-sdk) | 插件类型、清单与 API 契约 |
| [shared](shared) | 跨平台类型、模板与中英文文案 |
| [native](native) · [resources](resources) | Windows Office 助手及 OLE 源码、构建脚本和校验资源 |
| [tests](tests) | 单元、契约、端到端及原生测试 |
| [website](website) | 中英文官网、使用指南、练习文件和常见问题 |

</details>

## 贡献与反馈

**项目作者** [He-man (@hemanruc)](https://github.com/hemanruc) · **项目组织** [MolScienceX](https://github.com/MolScienceX)

欢迎在 [Issues](https://github.com/MolScienceX/MolDesign/issues) 或[反馈表单](https://f.kdocs.cn/g/KlGYnPPI/)提出建议，也欢迎提交 Pull Request。报告问题时，请注明软件版本、操作系统、复现步骤和预期结果。涉及文档嵌入时，请附上 Office 或 WPS 版本。请用公开的分子结构制作最小样本，保护未发表的研究数据。

## 许可与署名

除单独注明的部分外，项目代码采用 [Apache License 2.0](LICENSE)，允许商业使用。再分发请遵守第 4 条，附带许可证，标注修改并保留适用声明。分发衍生作品时可将相关[项目署名](NOTICE)保留在随附的 NOTICE、源代码、文档或符合条件的界面中。名称及标志的使用见[品牌声明](build/BRAND_NOTICE.txt)。

- Ketcher、Indigo 等组件保留原许可。内置结构模板由 [Ketcher 模板提取脚本](scripts/extract-templates.mjs)生成。详见[第三方声明](build/THIRD_PARTY_NOTICES.txt)及 [Noto 字体许可](packages/core/src/assets/fonts/OFL.txt)。
- NMR 集成模块采用 [MIT](build/NMR-MIT.txt)。[核磁数据及来源](packages/MolSpect-NMR-offline/nmr-data/README.md)由 [nmrshiftdb2 Database License](build/NMRShiftDB-DATA-LICENSE.txt) 单独许可，使用数据时请留意第 4.4、4.5 条。Contains information from nmrshiftdb2 (www.nmrshiftdb.org), made available under the nmrshiftdb2 Database License.
- 同位素数据见 [NIST 来源、修改说明与许可](packages/core/src/public/isotope-data/NIST-ISOTOPE-DATA-NOTICE.txt)。
