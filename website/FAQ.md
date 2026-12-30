# 分子设计 MolDesign · 常见问题

[中文使用指南](guide/pdf/MolDesign-使用手册.pdf) · [练习文件](guide/examples) · [English FAQ](#english-faq) · [问题反馈](https://github.com/MolScienceX/MolDesign/issues)

本文适用于 MolDesign 1.12.8。安装和办公软件嵌入步骤仅适用于 Windows，macOS 和 Linux 版正在开发中。

## Windows 提示安装权限不足怎么办？

先保存文档，退出 MolDesign 和办公软件。从[官网](https://des.molscience.org/)或 [GitHub Releases](https://github.com/MolScienceX/MolDesign/releases) 获取安装包。确认文件名和来源后，右键单击安装包，选择「以管理员身份运行」。

学校或单位电脑请联系管理员。如果 Windows 提示文件有风险，请暂停安装并核实来源，保留安全防护。

## 去哪里找结构模板、化学器材和薄层色谱板？

| 要做什么 | 从哪里开始 |
| --- | --- |
| 放置苯环 | 单击左栏 **SL**，搜索“苯”，选择「苯 Benzene」，再单击画布。1.12.8 包含 25 类、399 个结构模板。 |
| 画实验装置 | 长按 **SL** 左侧的 **TLC** 图标，选择「化学器材」。可从 54 件器材中搜索布氏漏斗等，拖到画布上。 |
| 绘制薄层色谱板 | 短按 **TLC**，在画布上按住鼠标拖出板。 |
| 复用自己的结构 | 框选结构，右键选择「存储到模板库」，以后从「我的模板」调用。 |

## 常用快捷键有哪些？

在「菜单 → 帮助 → 快捷键一览」查看完整清单。在画布工具、原子或化学键页单击按键框，按下新键，解决冲突后选择「保存快捷键」。若按键没有响应，请先结束文字输入，再单击画布。

| 操作 | 快捷键 | 操作 | 快捷键 |
| --- | --- | --- | --- |
| 新建 | `Ctrl+N` | 打开 | `Ctrl+O` |
| 保存 | `Ctrl+S` | 另存为 | `Ctrl+Shift+S` |
| 撤销 | `Ctrl+Z` | 重做 | `Ctrl+Y` |
| 复制 | `Ctrl+C` | 粘贴 | `Ctrl+V` |
| 全选 | `Ctrl+A` | 实际大小 | `Ctrl+0`（数字零） |
| 芳香化 | `Alt+A` | 检查结构 | `Alt+S` |

## 核磁预测不能用，怎么恢复？

打开「菜单 → 插件」，在「插件管理」下单击 **MolSpect-NMR-offline**。停用时选择「启用」。已卸载时在 Windows 版选择「从本地安装」，导入可验证的官方 .mdpkg 文件。「插件安装 → 安装模板插件」用于添加结构模板。详见[中文手册第 50 页](guide/pdf/MolDesign-使用手册.pdf#page=50)。

## 粘贴到 Word、PowerPoint 或 WPS 后怎样继续编辑？

1. 在 MolDesign 桌面版框选结构，按 `Ctrl+C`。
2. 在 Word 或 WPS 文字中单击正文。在 PowerPoint 或 WPS 演示中单击幻灯片空白处，退出文本框。按 `Ctrl+V`，粘贴选项中保留**嵌入对象**。
3. 双击结构，修改后关闭编辑窗口，选择「保存全部」。回到文档检查预览。
4. 按 `Ctrl+S` 保存文档或演示文稿。关闭并重开，双击同一对象核对改动。

如果粘贴成了图片，请从 MolDesign 重新复制并粘贴为嵌入对象。接收文档的电脑也需要安装 MolDesign 才能双击编辑。

## English FAQ

These instructions cover MolDesign 1.12.8. Installation and Office integration apply to Windows. The macOS and Linux editions are in development.

[User guide (PDF)](guide/pdf/MolDesign-User-Guide.pdf) · [Practice files](guide/en/examples)

**What if Windows asks for administrator permission?** Save your work and close MolDesign and Office applications. Verify the installer from the [official site](https://des.molscience.org/en/) or [Releases](https://github.com/MolScienceX/MolDesign/releases), then right-click it and select **Run as administrator**. On a managed PC, contact your administrator. If Windows flags the file as unsafe, stop and check its source. Keep security protections enabled.

**Where are the templates and lab equipment?** Click **SL** to search 399 structures in 25 categories. Hold **TLC** next to SL to choose from 54 pieces of lab equipment. Click TLC once and drag on the canvas to draw a plate. To reuse a drawing, select it and save it to your template library from the context menu.

**Where can I see keyboard shortcuts?** Open the keyboard shortcut list under **Menu → Help**. Select Canvas, Atom or Bond, click a key, press its replacement and resolve conflicts before choosing Save shortcuts. Use `Ctrl+0` for actual size, `Alt+A` to aromatize and `Alt+S` to check a structure. Finish text entry and click the canvas before using canvas shortcuts.

**Why is NMR prediction unavailable?** Under **Menu → Plugins → Manage plugins**, select **MolSpect-NMR-offline**. Enable it if disabled. If removed, use Install from file on Windows with a verified official .mdpkg. Install template plugin is for structures. See [page 50 of the guide](guide/pdf/MolDesign-User-Guide.pdf#page=50).

**How do I keep a pasted structure editable?** Copy the selected structure from MolDesign. Paste in the document body or on a blank area of the slide outside a text box. Keep the **embedded object**. Double-click to edit, close the editor and select **Save All**. Save and reopen the host document to verify the changes. If you pasted a picture, copy the structure again. Install MolDesign on any computer where you want to edit the object.
