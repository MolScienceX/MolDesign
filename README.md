[![分子设计 MolDesign · 让分子设计触手可及。Molecular Design at Your Fingertips.](.github/readme/moldesign.png)](https://des.molscience.org/)

<p align="center">
  <strong>与 Office、WPS 兼容、能本地预测核磁图谱的桌面版开源化学绘图软件</strong><br>
  Open-source chemical drawing with Office/WPS integration and offline NMR prediction.
</p>

<p align="center">
  <strong><a href="https://github.com/MolScienceX/MolDesign/releases/download/v1.12.8/MolDesign-1.12.8-x64.exe">下载 MolDesign 1.12.8</a></strong> · Windows x64 稳定版<br>
  Linux x64 试用版 · <a href="https://github.com/MolScienceX/MolDesign/releases/download/v1.12.8/moldesign_1.12.8_amd64.deb">Debian / Ubuntu (.deb)</a> · <a href="https://github.com/MolScienceX/MolDesign/releases/download/v1.12.8/MolDesign-1.12.8-linux-x64.tar.gz">压缩包 (.tar.gz)</a><br>
  <a href="https://des.molscience.org/">官网</a> · <a href="https://des.molscience.org/features">十一段操作实录</a> · <a href="https://github.com/MolScienceX/MolDesign/releases">所有版本</a> · <a href="https://github.com/MolScienceX/MolDesign/issues">反馈</a> · <a href="https://des.molscience.org/en/">English</a>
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
