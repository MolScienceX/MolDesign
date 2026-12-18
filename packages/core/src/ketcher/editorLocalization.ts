import { sessionLocale } from '../../../../shared/i18n'
// upstream-assumption: A-11
const translations: Readonly<Record<string, string>> = {
  'OK': '确定',
  'Ok': '确定',
  'Cancel': '取消',
  'Apply': '应用',
  'Add': '添加',
  'Close': '关闭',
  'Save': '保存',
  'Reset': '重置',
  'Delete': '删除',
  'Edit...': '编辑…',
  'Clear Canvas': '清空画布',
  'Open...': '打开…',
  'Open': '打开',
  'Save As...': '另存为…',
  'Save as...': '另存为…',
  'Undo': '撤销',
  'Redo': '重做',
  'Cut': '剪切',
  'Copy': '复制',
  'Paste': '粘贴',
  'Copy Image': '复制图像',
  'Copy as MOL': '复制为 MOL',
  'Copy as KET': '复制为 KET',
  'Copy to clipboard': '复制到剪贴板',
  'Paste from clipboard': '从剪贴板粘贴',
  'Settings': '设置',
  'Help': '帮助',
  'About': '关于',
  'History': '历史记录',
  'Fullscreen mode': '全屏模式',
  'Zoom Out': '缩小',
  'Zoom In': '放大',
  'Zoom 100%': '缩放至 100%',
  'Hand tool': '抓手工具',
  'Rectangle Selection': '矩形选择',
  'Lasso Selection': '套索选择',
  'Fragment Selection': '片段选择',
  'Select All': '全选',
  'Deselect All': '取消全选',
  'Select descriptors': '选择描述符',
  'Erase': '擦除',
  'Chain': '链',
  'Stereochemistry': '立体化学',
  'Charge Plus': '增加电荷',
  'Charge Minus': '减少电荷',
  'Rotate Tool': '旋转工具',
  'Horizontal Flip': '水平翻转',
  'Vertical Flip': '垂直翻转',
  'S-Group': 'S 基团',
  'Aromatize': '芳香化',
  'Dearomatize': '去芳香化',
  'Layout': '布局',
  'Clean Up': '清理结构',
  'Calculate CIP': '计算 CIP',
  'Check Structure': '检查结构',
  'Calculated Values': '计算值',
  'Add/Remove explicit hydrogens': '添加/移除显式氢',
  '3D Viewer': '3D 查看器',
  'Recognize Molecule': '识别分子',
  'Reaction Auto-Mapping Tool': '反应自动映射工具',
  'Reaction Auto-Mapping': '反应自动映射',
  'Reaction Mapping Tool': '反应映射工具',
  'Reaction Unmapping Tool': '反应取消映射工具',
  'Reaction Plus Tool': '反应加号工具',
  'Periodic Table': '元素周期表',
  'Extended Table': '扩展元素表',
  'Any atom': '任意原子',
  'R-Group Label Tool': 'R 基团标记工具',
  'R-Group Fragment Tool': 'R 基团片段工具',
  'Attachment Point Tool': '连接点工具',
  'Create a monomer': '创建单体',
  'Shape Ellipse': '椭圆形',
  'Shape Rectangle': '矩形',
  'Shape Line': '直线',
  'Add text': '添加文本',
  'Add Image': '添加图像',
  'Multi-Tailed Arrow Tool': '多尾箭头工具',
  'Arrow Open Angle Tool': '开口箭头工具',
  'Arrow Filled Triangle Tool': '实心三角箭头工具',
  'Arrow Filled Bow Tool': '实心弓形箭头工具',
  'Arrow Dashed Open Angle Tool': '虚线开口箭头工具',
  'Failed Arrow Tool': '失败反应箭头工具',
  'Retrosynthetic Arrow Tool': '逆合成箭头工具',
  'Arrow Both Ends Filled Triangle Tool': '双端实心三角箭头工具',
  'Arrow Equilibrium Filled Half Bow Tool': '平衡实心半弓形箭头工具',
  'Arrow Equilibrium Filled Triangle Tool': '平衡实心三角箭头工具',
  'Arrow Equilibrium Open Angle Tool': '平衡开口箭头工具',
  'Arrow Unbalanced Equilibrium Filled Half Bow Tool': '非平衡实心半弓形箭头工具',
  'Arrow Unbalanced Equilibrium Open Half Angle Tool': '非平衡开放半角箭头工具',
  'Arrow Unbalanced Equilibrium Large Filled Half Bow Tool': '非平衡大型实心半弓形箭头工具',
  'Arrow Unbalanced Equilibrium Filled Half Triangle Tool': '非平衡实心半三角箭头工具',
  'Arrow Elliptical Arc Filled Bow Tool': '椭圆弧实心弓形箭头工具',
  'Arrow Elliptical Arc Filled Triangle Tool': '椭圆弧实心三角箭头工具',
  'Arrow Elliptical Arc Open Angle Tool': '椭圆弧开口箭头工具',
  'Arrow Elliptical Arc Open Half Angle Tool': '椭圆弧开放半角箭头工具',
  'Single Bond': '单键',
  'Single Up Bond': '向上单键',
  'Single Down Bond': '向下单键',
  'Single Up/Down Bond': '向上/向下单键',
  'Double Bond': '双键',
  'Double Cis/Trans Bond': '顺/反双键',
  'Triple Bond': '三键',
  'Aromatic Bond': '芳香键',
  'Any Bond': '任意键',
  'Hydrogen Bond': '氢键',
  'Single/Double Bond': '单/双键',
  'Single/Aromatic Bond': '单/芳香键',
  'Double/Aromatic Bond': '双/芳香键',
  'Dative Bond': '配位键',
  'Single': '单键',
  'Single Up': '向上单键',
  'Single Down': '向下单键',
  'Single Up/Down': '向上/向下单键',
  'Double': '双键',
  'Double Cis/Trans': '顺/反双键',
  'Triple': '三键',
  'Aromatic': '芳香',
  'Any': '任意',
  'Hydrogen': '氢',
  'Single/Double': '单/双键',
  'Single/Aromatic': '单/芳香键',
  'Double/Aromatic': '双/芳香键',
  'Dative': '配位键',
  'Structure Library': '结构库',
  'Template Library': '模板库',
  'Functional Groups': '官能团',
  'Salts and Solvents': '盐和溶剂',
  'Search by elements...': '按元素搜索…',
  'Save to SDF': '保存为 SDF',
  'Click to add to canvas': '单击添加到画布',
  'No items found': '未找到项目',
  'Benzene': '苯',
  'Cyclopentadiene': '环戊二烯',
  'Cyclohexane': '环己烷',
  'Cyclopentane': '环戊烷',
  'Cyclopropane': '环丙烷',
  'Cyclobutane': '环丁烷',
  'Cycloheptane': '环庚烷',
  'Cyclooctane': '环辛烷',
  'Rings': '环',
  'Aromatics': '芳香族',
  'α-D-Sugars': 'α-D-糖类',
  'β-D-Sugars': 'β-D-糖类',
  'D-Sugars': 'D-糖类',
  'Sugars': '糖类',
  'Bicycles': '双环化合物',
  'Bridged Polycyclics': '桥联多环化合物',
  'Crown Ethers': '冠醚',
  'D-Amino Acids': 'D-氨基酸',
  'L-Amino Acids': 'L-氨基酸',
  'Heterocyclic Rings': '杂环化合物',
  'Nucleobases': '核碱基',
  '3D Templates': '3D 模板',
  'User Templates': '用户模板',
  'General': '常规',
  'Atoms': '原子',
  'Bonds': '化学键',
  'Server': '服务器',
  'Options for Debugging': '调试选项',
  'Reset to Select Tool': '重置为选择工具',
  'on': '开',
  'off': '关',
  'On': '开',
  'Off': '关',
  'After Paste': '粘贴后',
  'Rotation Step, º': '旋转步长（°）',
  'Show valence warnings': '显示化合价警告',
  'Atom coloring': '原子着色',
  'Show the Stereo flags': '显示立体化学标记',
  'Label display at stereogenic centers': '立体中心标签显示',
  'IUPAC style': 'IUPAC 样式',
  'Classic': '经典',
  'Absolute Center color': '绝对中心颜色',
  'AND Centers color': 'AND 中心颜色',
  'OR Centers color': 'OR 中心颜色',
  'Color stereogenic centers': '立体中心着色',
  'Labels Only': '仅标签',
  'Bonds Only': '仅化学键',
  'Labels And Bonds': '标签和化学键',
  'Auto fade And/Or center labels': '自动淡化 AND/OR 中心标签',
  'Text of Absolute flag': '绝对标记文本',
  'Text of AND flag': 'AND 标记文本',
  'Text of Mixed flag': '混合标记文本',
  'Text of OR flag': 'OR 标记文本',
  'Ignore the chiral flag': '忽略手性标记',
  'Font': '字体',
  'Font size': '字体大小',
  'Font size unit': '字体大小单位',
  'Sub font size': '次级字体大小',
  'Sub font size unit': '次级字体大小单位',
  'Display carbon explicitly': '显式显示碳原子',
  'Display charge': '显示电荷',
  'Display valence': '显示化合价',
  'Show hydrogen labels': '显示氢标签',
  'Aromatic Bonds as circle': '以圆圈显示芳香键',
  'Bond spacing': '键间距',
  'Bond thickness': '键宽度',
  'Bond thickness unit': '键宽度单位',
  'Stereo (Wedge) bond width': '立体（楔形）键宽度',
  'Stereo (Wedge) bond width unit': '立体（楔形）键宽度单位',
  'Bond length': '键长',
  'Bond length unit': '键长单位',
  'Reaction component margin size': '反应组分边距',
  'Reaction component margin size unit': '反应组分边距单位',
  'Hash spacing': '阴影线间距',
  'Hash spacing unit': '阴影线间距单位',
  'Image resolution': '图像分辨率',
  '% of length': '长度百分比',
  'dearomatize-on-load': '加载时去芳香化',
  'Smart-layout': '智能布局',
  'Ignore stereochemistry errors': '忽略立体化学错误',
  'Ignore pseudoatoms at mass': '计算质量时忽略伪原子',
  'Add Rsites at mass calculation': '计算质量时包含 R 位点',
  'Add Isotopes at mass calculation': '计算质量时包含同位素',
  'Show atom Ids': '显示原子 ID',
  'Show bonds Ids': '显示化学键 ID',
  'Show half bonds Ids': '显示半键 ID',
  'Show loop Ids': '显示环 ID',
  'Display mode': '显示模式',
  'Lines': '线框',
  'Balls and Sticks': '球棍模型',
  'Licorice': '棒状模型',
  'Background color': '背景颜色',
  'Light': '浅色',
  'Dark': '深色',
  'Label coloring': '标签着色',
  'No': '无',
  'Bright': '亮色',
  'Black and White': '黑白',
  'Black': '黑色',
  'high': '高',
  'low': '低',
  'Open from File': '从文件打开',
  'Save to File': '保存到文件',
  'Set ACS Settings': '应用 ACS 设置',
  'Open structure': '打开结构',
  'Open from file': '从文件打开',
  'Open from image': '从图像打开',
  'or drag file here': '或将文件拖到此处',
  'Image Recognition service is not available': '图像识别服务不可用',
  'Open as New Project': '作为新项目打开',
  'Open as new Project': '作为新项目打开',
  'Add to Canvas': '添加到画布',
  'Structure will be loaded as fragment and added to Clipboard': '结构将作为片段加载并添加到剪贴板',
  'Import Structure from Image': '从图像导入结构',
  'Save Structure': '保存结构',
  'File name:': '文件名：',
  'File format:': '文件格式：',
  'Preview': '预览',
  'Warnings': '警告',
  'Save to Templates': '保存到模板',
  'Can not display binary content': '无法显示二进制内容',
  'Atom Properties': '原子属性',
  'Bond Properties': '化学键属性',
  'Atom Type': '原子类型',
  'Special': '特殊',
  'Label': '标签',
  'List': '列表',
  'Not List': '非列表',
  'Not list': '非列表',
  'Alias': '别名',
  'Charge': '电荷',
  'Valence': '化合价',
  'Isotope (atomic mass)': '同位素（原子质量）',
  'Radical': '自由基',
  'Monoradical': '单自由基',
  'Diradical (singlet)': '双自由基（单线态）',
  'Diradical (triplet)': '双自由基（三线态）',
  'Ring bond count': '环键数量',
  'H count': '氢原子数',
  'Substitution count': '取代数',
  'Unsaturated': '不饱和',
  'Saturated': '饱和',
  'Aromaticity': '芳香性',
  'aromatic': '芳香族',
  'aliphatic': '脂肪族',
  'Implicit H count': '隐式氢原子数',
  'Ring membership': '环成员关系',
  'Ring size': '环大小',
  'Connectivity': '连接性',
  'Chirality': '手性',
  'anticlockwise': '逆时针',
  'clockwise': '顺时针',
  'Custom Query': '自定义查询',
  'Inversion': '反转',
  'Inverts': '反转',
  'Retains': '保留',
  'Exact change': '精确变化',
  'Query specific': '查询特定属性',
  'Reaction flags': '反应标记',
  'As drawn': '按绘制状态',
  'Type': '类型',
  'Topology': '拓扑',
  'Either': '任意',
  'Ring': '环',
  'Reacting Center': '反应中心',
  'Unmarked': '未标记',
  'Not center': '非中心',
  'Center': '中心',
  'No change': '无变化',
  'Made/broken': '形成/断裂',
  'Order changes': '键级变化',
  'Made/broken and changes': '形成/断裂并变化',
  'Attachment Points': '连接点',
  'Primary attachment point': '主连接点',
  'Secondary attachment point': '次连接点',
  'R-Group Logic Condition': 'R 基团逻辑条件',
  'Always': '总是',
  'Enhanced Stereo': '增强立体化学',
  'Enhanced Stereochemistry': '增强立体化学',
  'Enhanced stereochemistry...': '增强立体化学…',
  'Add to AND': '添加到 AND',
  'Add to OR': '添加到 OR',
  'Group': '组',
  'Create new AND Group': '新建 AND 组',
  'Create new OR Group': '新建 OR 组',
  'Text Editor': '文本编辑器',
  'Text formatting toolbar': '文本格式工具栏',
  'symbols': '符号',
  'Font Size': '字体大小',
  'Text:': '文本：',
  'Structure Check': '结构检查',
  'Structure Check Settings': '结构检查设置',
  'Check': '检查',
  'Last check:': '上次检查：',
  'No errors detected': '未检测到错误',
  'Pseudoatom': '伪原子',
  'Query': '查询',
  'Overlapping Atoms': '重叠原子',
  'Overlapping Bonds': '重叠化学键',
  'R-Groups': 'R 基团',
  '3D Structure': '3D 结构',
  'Chiral flag': '手性标记',
  'Chemical Formula': '分子式',
  'Molecular Weight': '分子量',
  'Exact Mass': '精确质量',
  'Elemental Analysis': '元素分析',
  'Mode': '模式',
  'Discard': '丢弃',
  'Keep': '保留',
  'Alter': '更改',
  'Clear': '清除',
  'Query properties': '查询属性',
  'Query bonds': '查询键',
  'Bond type': '键类型',
  'Edit selected bonds...': '编辑所选化学键…',
  'Edit selected atoms...': '编辑所选原子…',
  'Change direction': '更改方向',
  'Attach S-Group...': '附加 S 基团…',
  'Edit S-Group...': '编辑 S 基团…',
  'Highlight': '高亮',
  'No highlight': '取消高亮',
  'Mark as a...': '标记为…',
  'Base': '碱基',
  'Sugar': '糖',
  'Phosphate': '磷酸',
  'Error message': '错误消息',
  'Version': '版本',
  'Build at': '构建时间',
  'Build': '构建',
  'Feedback': '反馈',
  'Standalone': '独立模式',
  'for paste': '用于粘贴',
}

const errorTranslations: Readonly<Record<string, string>> = {
  'Error processing file': '处理文件时出错',
  'This feature is not available in your browser': '当前浏览器不支持此功能',
  'Unable to accept file(s). Make sure you upload 1 image.': '无法接收文件。请确保只上传 1 张图像。',
  'Bad file': '文件格式错误',
  'Wrong label': '标签错误',
  'Invalid atom list': '原子列表无效',
  'Invalid special atom': '特殊原子无效',
  'Invalid charge value': '电荷值无效',
  'Invalid isotope value': '同位素值无效',
  'Invalid custom query': '自定义查询无效',
  'Wrong atom symbol': '原子符号错误',
  'Filename should contain at least one character': '文件名至少应包含一个字符',
  'Filename is too long': '文件名过长',
  'Convert error!': '结构转换失败',
  'Invalid structure': '化学结构无效',
  'Structure is empty': '化学结构为空',
  'No structure': '没有化学结构',
  'Server is not available': '服务器不可用',
  'Service is not available': '服务不可用',
  'Network Error': '网络错误',
  'The structure cannot be saved as *.MOL due to reaction arrows.': '含反应箭头的结构不能保存为 MOL 文件，请改用 RXN 或 .mold 格式',
  'The structure cannot be saved as *.RXN: there is no reaction arrows.': '当前文档没有反应箭头，不能保存为 RXN 文件',
}

const translatedAttributes = ['title', 'placeholder', 'aria-label', 'alt'] as const
const chemicalFieldPattern =
  /smiles|smarts|struct|molfile|rxn|inchi|chemical|custom.?query|atom.?list|pseudo|alias|charge|isotope/i

function normalize(value: string): string {
  return value.replaceAll('…', '...').replace(/\s+/g, ' ').trim()
}

function translateCore(value: string): string | undefined {
  const normalized = normalize(value)
  const direct = Object.hasOwn(translations, normalized)
    ? translations[normalized]
    : undefined
  if (direct) return direct

  const suffix = normalized.match(/^(.+?)\s*(\([^()]*\))$/)
  if (suffix) {
    const translated = translateCore(suffix[1])
    if (translated) return `${translated} ${suffix[2]}`
  }

  const atom = normalized.match(/^Atom ([A-Z][a-z]?|\*)$/)
  if (atom) return `原子 ${atom[1]}`

  const preview = normalized.match(/^([A-Za-z0-9]+) preview$/)
  if (preview) return `${preview[1]} 预览`

  return undefined
}

function localizeText(value: string): string {
  const parts = value.match(/^(\s*)([\s\S]*?)(\s*)$/)
  if (!parts || !parts[2]) return value
  if (import.meta.env.MODE !== 'production' && /^[A-Za-z][A-Za-z0-9 .,'!?()\-]{2,}$/.test(parts[2]) && !translateCore(parts[2])) {
    console.warn('[i18n-miss]', parts[2])
  }
  const translated = translateCore(parts[2])
  return translated ? `${parts[1]}${translated}${parts[3]}` : value
}

function isChemicalField(element: Element): boolean {
  if (element.tagName === 'TEXTAREA') return true
  if (element.closest('[data-ketcher-chemical-content]')) return true
  const identity = [
    element.getAttribute('name'),
    element.getAttribute('id'),
    element.getAttribute('data-testid'),
  ]
    .filter(Boolean)
    .join(' ')
  return chemicalFieldPattern.test(identity)
}

function localizeElement(element: Element): void {
  for (const attribute of translatedAttributes) {
    if (attribute === 'placeholder' && isChemicalField(element)) continue
    const value = element.getAttribute(attribute)
    if (!value) continue
    const translated = localizeText(value)
    if (translated !== value) element.setAttribute(attribute, translated)
  }

  if (element.tagName === 'INPUT') {
    const input = element as HTMLInputElement
    if (!['button', 'submit', 'reset'].includes(input.type)) return
    const translated = localizeText(input.value)
    if (translated !== input.value) input.value = translated
  }
}

function localizeTextNode(node: Text): void {
  if (
    node.parentElement?.closest(
      'textarea, svg, script, style, [contenteditable="true"], [data-ketcher-chemical-content]',
    )
  ) {
    return
  }
  const translated = localizeText(node.data)
  if (translated !== node.data) node.data = translated
}

function localizeNode(node: Node): void {
  if (node.nodeType === 3) {
    localizeTextNode(node as Text)
    return
  }
  if (node.nodeType !== 1) return
  const element = node as Element
  localizeElement(element)
  element.querySelectorAll('*').forEach(localizeElement)
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  let textNode = walker.nextNode()
  while (textNode) {
    localizeTextNode(textNode as Text)
    textNode = walker.nextNode()
  }
}

export function startEditorLocalization(root: HTMLElement): () => void {
  if (sessionLocale() !== 'zh-CN') return () => undefined
  localizeNode(root)
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.type === 'childList') {
        mutation.addedNodes.forEach(localizeNode)
      } else if (mutation.type === 'characterData') {
        localizeTextNode(mutation.target as Text)
      } else {
        localizeElement(mutation.target as Element)
      }
    }
  })
  observer.observe(root, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...translatedAttributes, 'value'],
  })
  return () => observer.disconnect()
}

export function localizeEditorMessage(message: string): string {
  if (sessionLocale() !== 'zh-CN') return message
  if (!message || /^错误：/.test(message) || /[\u3400-\u9fff]/.test(message)) {
    return message
  }

  const normalized = normalize(message)
  const direct = Object.hasOwn(errorTranslations, normalized)
    ? errorTranslations[normalized]
    : undefined
  if (direct) return `错误：${direct}`

  const filePrefix = 'Unable to accept file(s).'
  if (message.startsWith(filePrefix)) {
    return `错误：无法接收文件。${message.slice(filePrefix.length).trimStart()}`
  }

  return `错误：${message}`
}

export function localizeEditorError(error: unknown): string {
  const rawMessage = error instanceof Error ? error.message : String(error)
  const message = rawMessage
    .replace(/^Error invoking remote method '[^']+':\s*/, '')
    .replace(/^Error:\s*/, '')
  return localizeEditorMessage(message)
}
