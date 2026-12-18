/**
 * 上游表面清单（Upstream Surface）
 *
 * Ketcher 升级时唯一需要逐条核对的"我们依赖的上游 DOM / 文案面"。
 * 每条对应 `UPSTREAM-ASSUMPTIONS.md`：
 * - REQUIRED_TESTIDS       → A-06（原生 testid）
 * - LAYOUT_CSS_ANCHORS     → A-10（`styles/editor-layout.css` 隐藏/布局依赖的上游 class 与 testid）
 * - I18N_TABLE_LOCATION    → A-11（汉化翻译键表唯一位于该文件）
 * - HISTORY_FIELDS         → A-25（结构撤销栈与指针，K-C17）
 * - PRESENTATION_LOAD_APIS → A-27（载入带呈现数据的 KET 时的坐标保留与视图调整）
 * - RENDER_OPTION_APIS     → A-28（只给当前标签的编辑器应用图稿样式并重画时依赖的引擎成员）
 * - NOMINAL_RENDER_APIS    → A-29（ACS 1996 图稿按标称像素值渲染时依赖的引擎成员）
 * - NOMINAL_FONT_ANCHOR    → A-29（`styles/editor-layout.css` 按标称字号显示文字时依赖的节点属性）
 *
 * 改动必须三处同步：本文件、`UPSTREAM-ASSUMPTIONS.md`、对应的实现/样式文件。
 * 本清单只做"文档化常量"，不做运行时校验；运行时校验由 K-C06 / K-C10 / K-C11 契约测试承担。
 */

/** A-06：启动自检必须存在的 7 个原生 testid（`editorService.verifyEditorCommandSurface` 消费）。 */
export const REQUIRED_TESTIDS = [
  'zoom-selector',
  'settings-button',
  'select-rectangle',
  'erase',
  'enhanced-stereo',
  'undo',
  'redo',
] as const

/**
 * A-10：`styles/editor-layout.css` 用来隐藏上游工具栏、重排画布的上游锚点。
 * 每条都是该 CSS 文件里的真实选择器片段；上游改类名或 testid 时，隐藏会失效、原生栏露出。
 */
export const LAYOUT_CSS_ANCHORS = [
  'App-module_app',
  'App-module_canvas',
  'FloatingTools-module_wrapper',
  'top-toolbar',
  'left-toolbar',
  'bottom-toolbar',
  'right-toolbar',
  'settings-button',
] as const

/** A-11：汉化翻译键表的唯一位置；新增/修改翻译只能在此文件。 */
export const I18N_TABLE_LOCATION = 'packages/core/src/ketcher/editorLocalization.ts' as const

/** A-25：结构撤销深度以 K-C17 实测的 32 步上限及这两个上游字段为准。 */
export const HISTORY_FIELDS = ['historyPtr', 'historyStack'] as const

/** A-27：载入带颜色或高亮的 KET 时，先保留模型坐标载入，编号映射完成后再调整视图。 */
export const PRESENTATION_LOAD_APIS = ['preserveCanvasPosition', 'zoomAccordingContent'] as const

/** A-28：引擎的设置服务是进程级单例；各标签的样式经这些成员只写进自己的渲染器并原地重画，不调用 editor.setOptions。 */
export const RENDER_OPTION_APIS = [
  'render.userOptions', 'render.updateOptions', 'render.options', 'render.constructor', 'render.update',
  'render.viewBox', 'render.setViewBox', 'render.clientArea', 'editor.serverSettings',
] as const

/** A-29：引擎换算像素时取整；ACS 1996 来源的图稿把仍是标称值的项写进渲染选项后重画。 */
export const NOMINAL_RENDER_APIS = ['render.options', 'render.update'] as const

/** A-29：引擎画出的结构标签带取整后的字号属性；文字对象带 data-text-id 且 text-anchor 为 start，样式表靠这些区分两者。 */
export const NOMINAL_FONT_ANCHOR = "text[font-size='13px']:not([data-text-id]):not([text-anchor='start'])" as const
