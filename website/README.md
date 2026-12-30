# 分子设计 MolDesign · 使用指南与常见问题

[中文使用指南（PDF）](guide/pdf/MolDesign-使用手册.pdf) · [English user guide (PDF)](guide/pdf/MolDesign-User-Guide.pdf) · [常见问题 / FAQ](FAQ.md)

两份手册均适用于 **MolDesign 1.12.8**，各 50 页。打开 PDF 后可从第 2、3 页的目录跳到对应主题。首次使用可从第 8 页开始，跟着练习画出苯酚、保存并重新打开。需要在 Office 或 WPS 里修改分子时，从第 18 页开始看。第 17、29、43 和 50 页分别讲分子模板、实验器材、快捷键和插件管理，完整模板与器材索引见第 44 页。

| 练习 | 中文文件 | English files |
| --- | --- | --- |
| 画出第一个分子 | [苯酚](guide/examples/01-苯酚.mold) | [Phenol](guide/en/examples/01-Phenol.mold) |
| 移动斑点，观察 Rf | [薄层色谱](guide/examples/04-薄层色谱.mold) | [TLC plate](guide/en/examples/04-TLC-Plate.mold) |
| 在演示文稿里编辑结构 | [非那西丁](guide/examples/10-非那西丁.mold) | [Phenacetin](guide/en/examples/10-Phenacetin.mold) |
| 全部示例 | [15 个练习文件](guide/examples) | [All 15 files](guide/en/examples) |

在 GitHub 文件页点击 **Download raw file** 下载原文件，再用 MolDesign 打开。每份 PDF 也内嵌对应语言的练习文件，阅读器不显示附件时可直接使用上表。

## 在本地浏览官网

用浏览器打开 `website/index.html`。也可以在仓库根目录执行以下命令，访问 [中文首页](http://127.0.0.1:8000/) 或 [English home](http://127.0.0.1:8000/en/)。

```sh
python -m http.server 8000 --bind 127.0.0.1 --directory website
```

| 内容 | 中文 | English |
| --- | --- | --- |
| 首页 | `index.html` | `en/index.html` |
| 功能演示 | `features.html` | `en/features.html` |
| 使用指南 | `guide/index.html` | `guide/en/index.html` |
| 常见问题 | `faq.html` | `en/faq.html` |

## 维护网站

以本目录作为静态站点根目录发布，保留子目录与文件名大小写。网页可直接使用，无需构建桌面软件或 Web 编辑器。

- [guide/pdf](guide/pdf) 存放两份手册。更新时同步检查页内下载、练习文件和仓库首页入口。
- [assets/css](assets/css) 和 [assets/js](assets/js) 存放样式与脚本。[images](images) 存放站点插图，指南插图随中英文页面分开维护。
- [media](media) 每种语言各有 11 段实录。实验器材、分子模板、快捷键、插件管理的 4 段取自 1.12.8 网页版。保留视频相对路径，便于已分享的链接继续使用。
- 更新问答时同步检查两种语言的网页与 [GitHub 阅读版](FAQ.md)。直接提交修改过的文件，整站 ZIP 留在仓库外。

两个首页的 Windows 下载地址均指向 1.12.8。macOS 和 Linux 使用独立的预告位置。提供可下载版本时，分别更新两种语言的首页、安装说明和常见问题，核对系统要求与安装包链接。
