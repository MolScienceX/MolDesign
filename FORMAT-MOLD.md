# MolDesign `.mold` 分子结构文档格式

**格式名称：** MolDesign Molecular Document
**写入版本**　所有文档写 `formatVersion = 2`。

**MIME 类型：** `application/vnd.moldesign.mold`
**文件扩展名：** `.mold`
本文描述 v2 容器与可选插件数据成员。“必须”“禁止”“可以”用于约束格式互操作性。

## 1. 设计目标

`.mold` 是一个 ZIP 容器，将完整可编辑画布与通用化学结构放在同一文件中：

- `content.ket` 是权威内容，保留 Ketcher 可表达的分子、反应、文本、图形、图片及版面。
- MOL V3000 或 RXN V3000 是可选的通用载荷，供 ChemDraw、RDKit 等第三方工具读取。
- `previews/preview.svg` 提供透明底矢量预览。
- `manifest.json` 记录文档身份、生成器、载荷降级情况和成员 SHA-256。
- `mimetype` 与双语 `README.txt` 便于快速识别和长期自救。

`.mold` 不加密，不包含可执行内容，不要求写入用户或机器身份信息。

## 2. ZIP 容器布局

```text
文档.mold
├── mimetype
├── manifest.json
├── README.txt
├── content.ket
├── structure.mol             # 与 reaction.rxn 互斥
│   或 reaction.rxn
├── styling.json              # 可选；本体改色、加粗线宽与用户高亮扩展
├── graphics.json             # 可选；括号、TLC 板与化学器材
├── previews/
│   └── preview.svg
└── plugins/                  # 可选，按插件 ID 分组
```

写入器必须满足：

1. 使用普通 ZIP，而非 ZIP64 专有扩展、加密 ZIP 或自解压程序。
2. `mimetype` 必须是第一个成员，压缩方式为 stored（不压缩，方法值 `0`）。
3. 其余成员使用 deflate（方法值 `8`）。
4. 所有成员的修改时间固定为 `1980-01-01 00:00:00`。
5. ZIP 归档注释为 ASCII 字符串 `moldesign-mold/2`。
6. 成员顺序固定为 `mimetype`、`manifest.json`、`README.txt`、`content.ket`、可选通用载荷、可选 `styling.json`、可选 `graphics.json`、`previews/preview.svg`、可选插件成员。
7. `structure.mol` 与 `reaction.rxn` 同时最多存在一个；没有化学内容或载荷生成失败时，两者均省略。
8. `styling.json` 仅在有本体改色、原子标签样式、加粗线宽或高亮时写入；`graphics.json` 仅在有括号、薄层色谱板或化学器材时写入。不支持这些扩展的读取器应忽略它们。
9. `previews/` 使用目录形式，为将来的其他预览成员保留位置。

`mimetype` 内容为一行 UTF-8 文本并带换行：

```text
application/vnd.moldesign.mold
```

## 3. 权威内容与派生成员

### 3.1 `content.ket`

这是唯一权威内容，必须是 Ketcher KET JSON。打开文档时，只要该成员完整有效，读取器就必须以它为准，不能用通用载荷或预览覆盖其版面和画布对象。

普通文字对象的段落对齐随 `content.ket` 保存。左对齐、居中和右对齐可以写在 KET 文本对象的 `paragraphs[].alignment` 中。含两端对齐或文字下划线的段落使用 Ketcher 支持的 `text/data` 表示，保留文字对象的位置和富文本内容。读写时保留段落次序、对齐与字符格式。结构上的原子标签字体、下划线和颜色另存于样式扩展。

结构型基团使用 KET `sgroups` 保存。Me、Et、Ph 以 `SUP` 和 `expanded=false` 表示收合状态，同时保留内部原子、键和一处外部连接。展开与解组直接读取组定义。独立放置的基团保存在独立的分子节点中。MOL V3000、CDXML 和 CDX 由引擎派生对应的 Superatom 信息。独立 Me 写入 CDX 后，内部原子标签可规范化为 `CH4`，SUP 名称保留为 `Me`。

反应原子编号保存在 KET 原子的 `mapping` 字段中。自动映射和清除编号在原画布上更新该字段，保留标题和图形。`.mold` 可保存完整画布，RXN 用于交换反应拓扑、箭头和原子编号。

### 3.2 `structure.mol` / `reaction.rxn`

通用载荷是有损派生副本，不保证表达文本、图形、图片、多尾箭头、精确反应版面或其他 KET 专属信息。

- `structure.mol` 必须为 MOL V3000。
- `reaction.rxn` 必须为 RXN V3000。
- 通用载荷可以独立解压并交给第三方化学软件。
- 通用载荷省略是正常语义，不表示容器损坏；应结合 `manifest.payload` 判断。

### 3.3 `previews/preview.svg`

透明底 SVG 预览。它仅用于显示，不是化学结构的权威来源。每次文档内容变化后，写入器必须重新生成预览，禁止结转旧预览。预览保留原子/键本体色、加粗线宽、原子/键区域高亮、环填充、括号和已提交的薄层色谱板，只排除编辑器选择态。

### 3.4 `README.txt`

UTF-8 中英双语自描述文本。基础内容如下：

```text
MolDesign 分子结构文档（.mold）/ MolDesign Molecular Document (.mold)

本文件是一个 ZIP 容器 / This file is a ZIP container:
- content.ket        完整可编辑画布（Ketcher KET，JSON）/ full editable canvas
- structure.mol      化学结构（MOL V3000，可被 ChemDraw/RDKit 等打开）
  或 reaction.rxn    反应结构（RXN V3000）/ chemical structure payload
- styling.json       可选本体改色、原子标签样式、加粗键和高亮 / optional colors, label styles, bold bonds and highlights
- graphics.json      可选方/圆/花括号、薄层色谱板和化学器材 / optional vector brackets, TLC plates and equipment
- previews/          预览图 / preview images
- manifest.json      元数据与完整性校验 / metadata and sha256 checksums

取走结构：解压本文件，用任意化学软件打开 structure.mol 或 reaction.rxn。
To extract: unzip and open structure.mol / reaction.rxn with any chemistry software.

损坏抢救：若 content.ket 损坏，structure.mol / reaction.rxn 仍可还原分子结构（文本、图形、版面将丢失）。
Salvage: if content.ket is corrupt, the payload still recovers the molecules.

格式规范见 MolDesign 仓库 FORMAT-MOLD.md / Format spec: FORMAT-MOLD.md, formatVersion 2
```

有插件成员时，末尾追加 `plugins/` 的保留提示。

### 3.5 `styling.json`（可选）

MolDesign 用该成员保存本体改色、加粗线宽和用户区域高亮，格式为 UTF-8 JSON：

```json
{
  "version": 2,
  "colorOverrides": [
    {
      "mol": "mol0",
      "atoms": { "2": "#1A73E8" },
      "bonds": { "3": "#E2001A" },
      "bondWidths": { "3": 3.2 },
      "atomLabels": { "2": { "fontFamily": "Arial", "underline": true, "color": "#841F78" } }
    }
  ],
  "highlights": [
    { "atoms": [0, 1, 2], "bonds": [0, 1], "color": "#FFCDD2", "kind": "glow" },
    { "atoms": [0, 1, 2, 3, 4, 5], "bonds": [0, 1, 2, 3, 4, 5], "color": "#BBDEFB", "kind": "ring" }
  ]
}
```

读取器接受 `version: 1` 和 `version: 2`。`colorOverrides` 按 KET 分子 ID 分组，原子/键键名为对应数字 ID，颜色为 CSS 颜色字符串；`bondWidths` 可省略，值为大于零的画布线宽数值。`highlights` 的 `atoms`、`bonds` 可省略；`kind` 为 `glow`（键/原子周围发光）或 `ring`（环内部填充），1.0.0 未写该字段的文档按 `glow` 兼容读取。可选的 `atomLabels` 按同一原子编号记录字体族、下划线和六位十六进制颜色；可选 `runs` 记录逐字符样式，每项为 `{ "start": 1, "end": 2, "bold": true, "fontFamily": "Times New Roman", "fontSize": 13, "italic": true, "underline": true, "superscript": true, "subscript": true, "color": "#841F78" }`，区间按引擎实际显示的标签字符计数（Unicode 上下标数字按 ASCII 计数，如 `CH₃` 的 `3` 为 2），字段均可省略；`superscript`/`subscript` 只改显示基线，不改化学组成。同一原子可在此并存字符格式、带圈电荷显示（`chargeCircle: true`）和一对附着电子点（`lonePair: true`）。形式电荷与自由基值保存在 `content.ket` 的原子上。没有改色、标签样式、逐字符样式、线宽和高亮时写入器省略整个成员。所有用户样式均进入 SVG/PNG 和 Office 导出，选择态不导出。该扩展不是权威化学结构，读取器不支持时必须忽略；其损坏或哈希不吻合不应阻止 `content.ket` 打开，应用会给出非阻断警告并忽略样式扩展。

**颜色替换与清除。** 沿用原有样式字段。环的 `atoms` 沿周边排列，换色和清除时同一组原子从任一点沿任一方向开始都指同一环。白色填充写为 `#FFFFFF` 并按实色显示。清除填充会去掉该环的所有填充记录。高亮按原子、键分别替换或删除，保留原组中其他成员。恢复本色只去掉对应的本体颜色覆盖。透明状态由无填充记录表示。

**手动定位。** 三种 Offset 均以标记中心相对所属原子的模型坐标保存。新拖动的偏移向量最长 0.75 个标准键长，沿拖动方向截取。旧稿仍按原格式校验，超出定位半径的合法历史值仅在呈现时限位，打开不改写原件。缺省或恢复自动位置继续按周围文字和键避让。

**电子标记。** 独立自由基和孤对电子分别使用 `radicalScale`、`lonePairScale`（图稿默认和原子覆盖）以及 `radicalOffset`、`lonePairOffset`（原子相对偏移）。单位、校验、旧版兼容边界同下。孤对的偏移取双点中点，不随文件缩放。离子自由基仍用电荷整体的位置与大小。

**电荷外观。** `manifest.extensions.style.chargeScale` 是全图电荷大小百分比，默认 100，范围 50～200。`styling.json` 的 `atomLabels[id].chargeScale` 可按原子覆盖该值，缺省跟随图稿。`atomLabels[id].chargeOffset` 可选，记录标记中心相对原子中心的模型坐标 `{ "x": 0.2, "y": -0.6 }`，右、下为正。每轴须为绝对值不超过 100 的有限数值，缺省自动避让。自由基离子的中心指正负号与点的中点。上述字段独立于化学属性，读取时忽略无效值。旧稿缺省按自动定位显示，原有圈号状态保持。旧版忽略新增显示属性，另存可能丢失调整，不改变结构与电荷。文件格式版本不变。

原子与键的键为 `content.ket` 的 KET 序。按 `root.nodes` 顺序依次读入各分子，原子与键分别从 0 连续编号。高亮的 `atoms` 和 `bonds` 使用同一编号。文档加载后，应用将这些编号映射到当前编辑器的结构编号。

### 3.6 `graphics.json`（可选）

MolDesign 用该成员保存独立矢量括号、薄层色谱板和化学器材，格式为 UTF-8 JSON：

```json
{
  "version": 1,
  "brackets": [
    { "id": "bracket-1", "kind": "square", "x1": 1, "y1": 2, "x2": 4, "y2": 6 },
    { "id": "bracket-2", "kind": "round", "x1": 5, "y1": 2, "x2": 8, "y2": 6, "angle": 30 },
    { "id": "bracket-3", "kind": "curly", "x1": 9, "y1": 2, "x2": 12, "y2": 6 }
  ],
  "plates": [
    { "id": "plate-1", "kind": "tlc", "x": 2, "y": 2, "width": 3.2, "height": 3.2, "columns": 2,
      "lanes": [
        { "id": "lane-1", "spots": [{ "id": "spot-1", "rf": 0.5 }] },
        { "id": "lane-2", "spots": [{ "id": "spot-2", "rf": 0.75 }] }
      ] }
  ],
  "equipment": [
    { "id": "equipment-1", "kind": "round-bottom-flask", "x": 10, "y": 6, "scale": 1, "angle": 15 }
  ]
}
```

`kind` 只允许 `square`、`round`、`curly`；`id` 为字符串；四个坐标均为有限数值，使用 Ketcher 模型坐标。读取器可规范化反向拖拽坐标。括号保留到 SVG/PNG 和 Office，但选择态不导出。没有括号时省略该成员；不支持或无法解析该扩展时忽略括号并保留权威 KET，应用给出非阻断警告。

**可选 `plates`**：同一 `graphics.json` 的可选数组，每项为一块独立薄层色谱板。`id` 为稳定字符串（当前写入 UUID）；`kind` 必须为 `tlc`；`x`/`y` 是左上角的 Ketcher 模型坐标（单位与 `content.ket` 原子坐标相同，原点在画布模型坐标原点，y 轴向下）；`width`/`height` 为正的模型单位。板不进入 `content.ket`，不改变苯等分子的原子、键或分子组成。读取器只在 `kind === 'tlc'` 且四个数值有限时保留；缺字段、未知 `kind` 或文件没有 `plates` 都按无板处理，旧稿照常打开。

**可选 `columns`/`lanes`/`spots`**：`columns` 为正整数，缺省按 `lanes.length` 或 1；`lanes` 是最多 `columns` 列的数组，每列 `{ id, spots, name? }`，`spots` 为 `{ id, rf }`。`rf` 使用板内坐标：基线为 0、前沿为 1，当前基线和前沿分别位于板高的 `0.78`、`0.08`，即 `rf = (baselineY - spotY) / (0.78 - 0.08) / height`，写入前夹到 `[0,1]`。两线重合或高度非正时读取器和编辑器都返回无效值（不写 `NaN`/`Infinity`），不显示斑点预览。旧板没有 `columns`/`lanes` 时按 1 列空板读取，首次加点时创建列；有未知字段忽略。板、列、斑点都是 `graphics.json` 的非权威扩展，缺失时保留 KET 与插件数据。`plates` 目前没有缩放或旋转字段；器材变换使用独立的 `equipment` 数组。板的选择态不写出；预览 SVG、SVG/PNG 导出包含已提交的板、列和斑点，普通 MOL/RXN 等通用交换格式不保证保留。

**列名与初始点。** `name` 为每列可选的纯文本物质名，最多 64 个 UTF-16 代码单元，清空即省略。只在新建板时给每列写一个独立的 `{ id, rf: 0 }`。读入、复制、撤销、重做和保存不补点、不按宽高重排列。显示用的占位文字不写入原生稿或导出。Rf 在点下方，物质名在列底，拥挤时按列换行。

**可选 `angle`（1.8.0 起）**：绕括号自身中心旋转的角度，单位为度，写入前归一化到 `[0,360)`；**0 与缺省都不写入该字段**。旧版本读取器忽略未知字段（括号以未旋转状态显示，不报错）；读取时只有合法有限数值才保留，非法值丢弃并给出 brackets 警告。



**可选 `equipment`**：同一 `graphics.json` 的可选数组，每项为一件独立化学器材。字段：

| 字段 | 类型 | 含义 |
| --- | --- | --- |
| `id` | 非空字符串 | 稳定 UUID，移动/变换/重开不变。 |
| `kind` | 枚举 | `beaker`、`erlenmeyer-flask`、`round-bottom-flask`、`test-tube`、`graduated-cylinder`、`funnel`、`condenser`、`hotplate`、`separatory-funnel`、`dropping-funnel`、`three-neck-flask`、`distillation-head`、`volumetric-flask`、`flat-bottom-flask`、`two-neck-flask`、`dropper`、`watch-glass`、`evaporating-dish`、`retort-stand`、`utility-clamp`、`ring-clamp`、`bosshead`、`test-tube-rack`、`tripod`、`spirit-lamp`、`wire-gauze`、`thermometer`、`glass-rod`、`burette`、`burette-clamp`。 |
| `x`, `y` | 有限数值 | 器材素材 viewBox 左上角在 Ketcher 模型坐标中的位置；y 轴向下。 |
| `scale` | 正有限数值，0.1–8 | 新放置默认 1.25，按实际缩放倍数定位包围框。打开既有文件按原值恢复。 |
| `angle` | 有限数值，缺省 0 | 绕素材局部中心旋转的度数，写入前归一化到 `[0,360)`；0 可省略。 |

器材不写入 `content.ket`，不改变分子原子、键或组成。器材外形由器材目录定义。器材目录的局部坐标是素材 SVG 的 viewBox 单位（左上原点、x 向右、y 向下），`100` 个局部单位等于 `1` 个 Ketcher 模型单位；`x/y` 是 viewBox 左上角在模型中的位置，`scale/angle` 绕素材局部中心作用，角度顺时针为正。接头坐标、类型、性别、朝向和配对条件由器材类型目录定义，不写入文件；将吸附后移动件的位置和方向写入既有 `x/y/angle`（零角度可省略），保留其原有 `scale`。读取器只保留白名单 `kind` 且四个数值合法的项；未知 kind、缺字段或非数组按无器材处理，旧稿照常打开。`equipment` 不影响括号、TLC 板、样式和插件数据。

## 4. `manifest.json`

清单为 UTF-8 JSON，最大 1 MiB。示例：

```json
{
  "format": "moldesign-mold",
  "formatVersion": 2,
  "document": {
    "id": "9f2c7a1e-3b4d-4e5f-8a9b-1c2d3e4f5a6b",
    "created": "2026-11-01T12:00:00.000Z",
    "modified": "2026-11-03T08:30:00.000Z"
  },
  "generator": {
    "app": "MolDesign",
    "version": "1.0.0",
    "ketcher": "3.21.0"
  },
  "authoritative": "content.ket",
  "payload": {
    "file": "structure.mol",
    "format": "mol-v3000",
    "lossy": true,
    "omitted": ["texts", "images"]
  },
  "members": [
    {
      "name": "mimetype",
      "sha256": "64 位小写十六进制 SHA-256",
      "bytes": 31
    }
  ],
  "extensions": {
    "style": { "bondLength": 1.8, "aromaticCircle": false },
    "plugins": []
  }
}
```

实际 `members` 数组必须列出本次写入的全部成员，但不含 `manifest.json` 自身。上面的数组仅展示一个条目的结构，不是完整示例。

### 4.1 字段定义

| 字段 | 类型与必填性 | 规范 |
|---|---|---|
| `format` | string，必填 | 固定为 `moldesign-mold`。 |
| `formatVersion` | integer，必填 | 固定写入 `2`。高于读取器支持版本时必须拒绝。 |
| `document.id` | UUID v4，必填 | 首次保存生成，在文档生命周期内不变；另存为保持同一身份。 |
| `document.created` | ISO 8601 UTC，必填 | 首次保存时间，之后冻结。格式为 `YYYY-MM-DDTHH:mm:ss.sssZ`。 |
| `document.modified` | ISO 8601 UTC，必填 | 每次保存更新。确定性字节比较时忽略此字段。 |
| `generator.app` | string，必填 | 固定为 `MolDesign`。 |
| `generator.version` | string，必填 | 写入器应用版本。 |
| `generator.ketcher` | string，必填 | 生成 KET 时使用的 Ketcher 基线版本，当前为 `3.21.0`。 |
| `authoritative` | string，必填 | 固定为 `content.ket`。 |
| `payload` | object，可选 | 有通用载荷时存在；没有化学内容或载荷生成失败时整体省略。 |
| `payload.file` | string，必填 | `structure.mol` 或 `reaction.rxn`。 |
| `payload.format` | string，必填 | 分别为 `mol-v3000` 或 `rxn-v3000`，必须与文件名一致。 |
| `payload.lossy` | boolean，必填 | 固定为 `true`。 |
| `payload.omitted` | string[]，必填 | 载荷无法表达的画布对象类别；没有遗漏时为 `[]`。 |
| `members` | array，必填 | 全部实际成员的名称、SHA-256 和解压后字节数，不含清单自身。 |
| `extensions` | object，必填 | `plugins` 为插件描述符数组，无插件成员时写 `[]`。`style` 可保存 Ketcher 文档样式选项。读取器忽略其中未知字段。 |

> **`extensions.style` 白名单**。读取器只接受 `DocumentStyle` 白名单内的键（`bondLength`、`bondLengthUnit`、`bondSpacing`、`bondThickness`、`bondThicknessUnit`、`stereoBondWidth`、`stereoBondWidthUnit`、`hashSpacing`、`hashSpacingUnit`、`reactionComponentMarginSize`、`reactionComponentMarginSizeUnit`、`imageResolution`、`preset`、`aromaticCircle`、`carbonExplicitly`、`showCharge`、`showValence`、`showStereoFlags`、`showValenceWarnings`、`atomColoring`、`font`、`fontsz`、`fontszUnit`、`fontszsub`、`fontszsubUnit`、`rotationStep`），并按类型和范围校验。遇到未知键或非法取值时，读取器忽略这些值并给出非阻断警告。写入方可以只写自己支持的子集。
>
> **新图稿与兼容回退（2026-12-06）**。新图稿在没有用户默认样式时写入 ACS 1996 的全部取值：键长 14.4 pt、线宽 0.6 pt、粗线宽 `stereoBondWidth` 2 pt、键间距 18%、虚楔间距 `hashSpacing` 2.5 pt、边距宽 `reactionComponentMarginSize` 1.6 pt、Arial 10 pt、`imageResolution` 为 `600`。应用设置和保存用户默认时只写白名单内的键。读取器对缺失的键逐项使用兼容回退：键长 40 px、键间距 15%、线宽 2 px、楔宽 6 px、虚楔间距 1.2 px、边距宽 20 px、字号与上下标字号 13 px、Arial、`imageResolution` 为 `72`、芳香环画圆、按元素着色、不显示立体标志。`stereoBondWidth` 到 `imageResolution` 这七个键自本次起进入白名单，较早版本的读取器会忽略它们并给出同样的非阻断警告。
>
> **`preset` 标记（2026-12-06）**。取值为 `acs-1996` 或 `custom`，表示图稿样式的来源。新建的 ACS 1996 图稿和在设置里显式载入 ACS 1996 预设的图稿写入 `acs-1996`，之后修改个别取值不改变这个标记；载入不带标记的预设会把整套样式连同标记一起换掉。读取器对带 `acs-1996` 标记的图稿逐项判断：键长、普通线宽、字号、上下标字号里仍等于 ACS 1996 取值的项按标称值渲染（14.4 pt 为 19.2 px、0.6 pt 为 0.8 px、10 pt 为 13.3333 px），改过的项按引擎的整数像素换算（例如 30.5 pt 画成 41 px）。没有标记或标记为 `custom` 的图稿全部按整数像素换算，与写入时的外观一致：14.4 pt 画成 19 px，1.5 px 线宽画成 2 px。本单之前保存的图稿都没有这个标记，即使各项取值与 ACS 1996 相同也不按标称值渲染，要在设置里重新载入并应用 ACS 1996 预设后保存。标称字号只用于原子标签等结构文字；文字对象的字号以它自己保存的为准。较早版本的读取器会忽略 `preset` 并给出非阻断警告。

`payload.omitted` 只允许：

- `texts`：文本对象；
- `simpleObjects`：图形对象；
- `images`：图片；
- `multitailArrows`：多尾箭头；
- `arrows`：因 RXN 失败而剥离普通反应箭头/加号后生成 MOL。

`members[].sha256` 是该成员解压后原始字节的 64 位小写十六进制 SHA-256；`members[].bytes` 是解压后字节数，不是压缩后大小。

未知清单字段和未知容器成员必须被忽略，以允许向后兼容的小步扩展。能够由 `extensions` 或新增成员表达的扩展不应提升主版本。

## 5. 通用载荷判定链

写入器按以下顺序执行，不得调换：

1. **零原子**：`struct().atoms.size === 0`，包括空白画布或只有文本、图形、图片、箭头的画布。省略通用载荷和 `payload` 字段，不发出警告。
2. **有原子且无反应箭头**：生成 MOL V3000，写入 `structure.mol`。
3. **有原子且有反应箭头**：
   1. 优先生成 RXN V3000，写入 `reaction.rxn`。按几何位置归派反应物、产物和试剂；组分全在箭头一侧等不完整反应仍是合法 RXN。
   2. RXN 生成失败时，解析权威 KET 的副本，过滤 `root.nodes` 中 `type === "arrow"` 和 `type === "plus"` 的节点，再转为 MOL V3000。禁止修改用户当前画布。写入 `structure.mol`，并在 `omitted` 中追加 `arrows`。
   3. 降级 MOL 仍失败时，省略通用载荷和 `payload` 字段，容器保存仍成功，并向用户提示：`本次保存未生成通用载荷（第三方软件将无法直接读取本文件结构）`。

原则是优先保化学连通性，再尽量保反应语义；所有派生成员必须在每次保存时从当前权威 KET 重新生成。

## 6. 确定性与原子写入

- 相同输入和相同 `document.modified` 必须产生完全相同的 ZIP 字节。
- 比较同一文档不同保存结果时，允许仅 `document.modified` 及受清单字节长度影响的 ZIP 偏移发生变化。
- 成员顺序、JSON 键顺序、压缩级别和固定时间戳必须稳定。
- 应用保存时应先写同目录临时文件，再原子替换目标文件，避免中途失败留下半份文档。

## 7. 读取与损坏抢救

### 7.1 旧版嗅探

读取 `.mold` 的前四字节：

- `50 4B 03 04`（`PK\x03\x04`）：按 ZIP 容器处理，版本以清单为准；
- 其他：按历史纯 KET UTF-8 文本文档处理。

历史纯 KET 文档再次保存时写为 v2 容器。

### 7.2 容错矩阵

| 情况 | 必须行为 |
|---|---|
| `format` 不符 | 拒绝：`这不是 MolDesign 文档`。 |
| `formatVersion` 高于支持版本 | 拒绝：`文件由更新版本的 MolDesign 创建，请升级后打开`。 |
| `mimetype` 缺失或内容不符 | 继续打开并记录非阻断警告。 |
| 未知成员或未知清单字段 | 忽略，不因扩展而拒绝。 |
| 某成员 SHA-256 或字节数不符 | 记录警告，不立即拒绝；按抢救链处理。 |
| 权威 `content.ket` 有效 | 使用权威 KET 打开。 |
| 权威内容缺失、哈希不符或 JSON 损坏 | 尝试从完好的通用载荷恢复。 |
| 权威内容和通用载荷均不可用 | 拒绝：`文件已损坏，无法读取`，不得生成半残画布。 |

从通用载荷恢复时必须提示：`文档权威内容损坏，已从通用载荷恢复分子结构，文本、图形、版面可能丢失`。所有警告都不应阻断有效内容打开；只有结构成功应用后，才应替换当前文档状态。

## 8. 解析安全

读取器必须限制资源消耗，并且绝不按容器成员名直接落盘：

- 单个成员解压后上限：64 MiB；
- 全部成员解压后总上限：128 MiB；
- 成员数量上限：1000；
- `manifest.json` 上限：1 MiB；
- 拒绝成员名中含 `..`、反斜杠、绝对路径或 Windows 驱动器路径的容器；
- 白名单外成员仅忽略；
- 清单字段必须逐一验证类型、日期、UUID、枚举、字节数和哈希格式；
- 文本成员使用严格 UTF-8 解码；
- 解析失败不得污染当前已打开文档。

## 9. 兼容性与版本演进

- MolDesign 1.0.0 的 OLE `CONTENTS` 使用 `moldesign-mold-base64/1\n` 加本容器 Base64，预览为独立 EMF；读取器也应接受 `\r\n` 前缀和历史裸 KET。
- v2 是最终格式版本。后续预览、视图状态和计算缓存通过可选成员或字段扩展。
- 写入器可以省略 `preview.png`、操作系统缩略图、计算缓存和数字签名。容器禁止加密和可执行内容。

## 10. 最小第三方读取流程

1. 读取前四字节，区分历史 KET 与 ZIP 容器。
2. 在成员数和解压大小限制内读取白名单成员，不落盘未知成员。
3. 解析并验证 `manifest.json`。
4. 校验已读取成员的 SHA-256 与字节数，收集非阻断警告。
5. 优先解析 `content.ket`；损坏时从 `structure.mol` 或 `reaction.rxn` 抢救。
6. 需要跨软件交换时，直接提取通用载荷；需要预览时，读取 `previews/preview.svg`。

<a name="11-v2-持久插件数据"></a>

## 11. 插件数据成员

### 11.1 数据归属

所有文档使用相同的容器版本。单个插件升级自己的数据格式时，递增其 `schemaVersion`。

对用户有独立价值的内容应随文档保存，例如人工调整的构象、选定的构象、电荷、自旋多重度和计算方法。插件应把可重建缓存存放在文档之外。写入容器的插件成员一律按用户成果保留。核心将它们视作数据，打开文件不会启动插件程序。

### 11.2 清单与成员

`manifest.extensions.plugins` 为描述符数组。纯二维文档和显式导出的纯二维副本使用空数组。下例登记一个含两个成员的插件，清单的 `members` 数组还须分别登记这些文件的展开字节数与 SHA-256。

```json
{
  "id": "org.example.conformers",
  "schemaVersion": 7,
  "members": [
    "plugins/org.example.conformers/coordinates.json",
    "plugins/org.example.conformers/calculation.json"
  ]
}
```

- `id` 遵循插件清单的 ID 规则。同一文档中每个 ID 最多登记一次。`schemaVersion` 为正的安全整数。`members` 至少有一项，每项为完整归档路径，名称唯一。
- 路径位于 `plugins/<id>/` 内，每段由 ASCII 字母、数字、下划线、连字符或点构成，首字符不能为点。适用第 8 节的路径和资源限制，禁止含 `..` 的名称。重复 ZIP 成员使容器无效。
- 描述符和成员清单条目允许附加 JSON 字段。普通保存、另存为原生格式、标签切换和草稿恢复必须保留这些字段的 JSON 值以及每个成员解压后的原始字节，包括未安装、已停用及数据版本较新的插件。重新压缩时按插件 ID 和成员路径排序，追加在 `previews/preview.svg` 之后。描述符内数组的原始顺序保留。
- 宿主按已登记的所有者提供数据访问。只有拥有该命名空间并支持相应数据版本的插件才能提交更新。插件卸载不构成文档修改。用户主动移除时须列出受影响数据。导出纯二维副本时同样列出省略项，源文档继续保留插件数据。

### 11.3 构象及化学计算的有效性

构象插件应保存坐标单位、各构象的坐标、稳定原子键，以及所依据的二维分子绑定。计算设置应明确电荷和自旋多重度。二进制及 JSON 载荷的内部布局由插件的 `schemaVersion` 定义。

宿主可识别的可选描述符字段 `binding` 包含 `algorithm: "ket-molecule-v1"`、KET 根节点引用 `moleculeRef`、按该分子 KET 原子顺序排列的唯一字符串 `atomIds` 和 `sha256`。插件按稳定键关联构象中的原子。此算法限于独立、有坐标的普通分子。校验时按引用找到分子，移除分子、原子和键的 `color` 及图例位置 `stereoFlagPosition`，用相对于首原子的坐标替换绝对位置并取六位小数。保留原子、键的顺序、立体字段及其他分子字段。缺省键表和存在的空键表分别编码。对键名排序后的紧凑 JSON 取 UTF-8 的 SHA-256。根的文字和图形不参与。相同签名对应多个分子、缺失目标、跨节点连接、未知算法或映射无法确认时均须复核。

使用三维坐标进行计算或生成输入文件前必须对当前画布重新校验。仅改标题、改显示颜色或整体平移时绑定可继续使用。元素、键级和立体信息变化后保留成员原文，阻止自动沿用旧坐标。原子重排及局部几何调整也可能触发保守复核。只有用户或插件重新建立有效映射后，才能将构象作为当前结构的计算输入。

### 11.4 损坏与另存

当插件记录缺项、成员缺失、大小或哈希不符、归属不明时，报告涉及的插件或路径。二维内容可用时继续打开。一个插件的成员作为整体恢复，副本省略不完整的插件组并保留其他通过校验的组。普通保存默认建议新的恢复副本名，并拒绝重选原路径。原件保留供后续抢救。容器级路径、大小、重复名称和不可解析清单仍按整体错误处理。超出限制的写入须在替换原件前失败。

## 附录　历史文件

旧版本写出的 `formatVersion = 1` 容器和纯 KET `.mold` 仍可打开。再次保存时写成 v2。只支持 v1 的旧读取器需要升级才能打开 v2 容器。
