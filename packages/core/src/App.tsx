import { useEditorTabs } from './components/tabs/useEditorTabs'
import { useNmrWindows } from './components/nmr/useNmrWindows'
import { EditorTab } from './components/tabs/EditorTab'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { bindTouchContextMenu } from './services/contextMenu/touchContextMenu'
import { getPlatform, getDocumentFiles } from './platform'
import { findBondIdAtEvent } from './ketcher'
import { EditorWorkspace } from './ketcher/MountedEditor'
import './ketcher/editorStyles'
import { editorService } from './ketcher/editorService'
import { verifyEngineVersion } from './ketcher/editorCompatibility'
import { documentService } from './services/document/documentService'
import { connectPropertiesWindow } from './services/document/chemicalProperties'
import type { ChemicalPropertiesState } from './ketcher/chemicalPropertiesRequest'
import { oleDocumentService } from './services/office/oleDocumentService'
import { useDirtyState } from './hooks/useDirtyState'
import { useRenderViewport } from './hooks/useRenderViewport'
import { UnsavedChangesDialog } from './components/UnsavedChangesDialog'
import { ConfirmDialog } from './components/dialogs/ConfirmDialog'
import { SoftwareUpdateNotice } from './components/SoftwareUpdateNotice'
import { RecoveryDialog } from './components/dialogs/RecoveryDialog'
import { RetainedDraftsDialog } from './components/dialogs/RetainedDraftsDialog'
import { AboutDialog } from './components/AboutDialog'
import { TitleBar } from './components/shell/TitleBar'
import { MenuBar } from './components/commands/MenuBar'
import { LeftToolBar, RightElementPanel, BottomViewBar } from './components/commands/ToolPanels'
import { SettingsCenter } from './components/dialogs/SettingsCenter'
import { FeedbackPopover } from './components/dialogs/FeedbackPopover'
import { PerspectiveDialog } from './components/dialogs/PerspectiveDialog'
import { TemplatePanel } from './components/templates/TemplatePanel'
import { ExperimentalTemplatePanel } from './components/templates/ExperimentalTemplatePanel'
import { OfficialNmrDialog } from './components/dialogs/OfficialNmrDialog'
import { TemplatePluginDialog } from './components/dialogs/TemplatePluginDialog'
import type { TemplatePlugin } from '../../../shared/templatePlugins'
import { templateService } from './services/template/templateService'
import { scheduleStructureCheck, cancelStructureCheck } from './services/check/structureCheckService'
import { ContextMenu } from './components/commands/ContextMenu'
import { ErrorMarkLayer } from './components/canvas/ErrorMarkLayer'
import { ChargeControl } from './components/canvas/ChargeControl'
import { GridLayer } from './components/canvas/GridLayer'
import { InlineTextEditor, type InlineTextPosition } from './components/canvas/InlineTextEditor'
import { TextFormatToolbar } from './components/canvas/TextFormatToolbar'
import { ImportPlacementPreview } from './components/canvas/ImportPlacementPreview'
import { contextHit, selectExclusively, isNativeAtomPropsDispatch, type HitResult } from './services/contextMenu/contextMenuService'
import { ColorDialog, ImportDialog, MoleculePropertiesDialog, SearchDialog, ShortcutsDialog, StructureCheckDialog } from './components/dialogs/Dialogs'
import { commandAvailable, commandById, findCommand, type Command } from './services/commands/commandRegistry'
import { registerToolCommands } from './services/commands/toolCatalog'
import { emitShellEvent, subscribeShellEvent } from './services/commands/shellEvents'
import { AtomLabelInput, type AtomLabelEdit } from './components/canvas/AtomLabelInput'
import { editStructureLabel } from './services/document/documentPresentation'
import { classifyAtomLabel, terminalAtomSymbol } from './services/canvas/atomLabels'
import { localizeEditorError } from './ketcher/editorLocalization'
import { ErrorBoundary } from './components/ErrorBoundary'
import { ToastStack, type ToastAction, type ToastLevel, type ToastMessage } from './components/shell/ToastStack'
import { NmrWindow } from './components/nmr/NmrWindow'
import { RotateBracketDialog } from './components/dialogs/RotateBracketDialog'
import { createIndexedDbDraftStore, getActiveAutosave, setActiveAutosave, startAutosave } from './services/document/autosave'
import { bindDocumentLifecycle, recoveryService, restoreCrashRecovery } from './services/document/crashRecovery'
import { message, sessionLocale } from '../../../shared/i18n'
import { hasModalDialog, isComposingKeyboardEvent, isTextEditingField, shouldBlockCanvasCommand } from './services/input/keyboardFocus'
import { drawingInput } from './services/commands/drawingInput'
import { matchKeyboardCommand } from './services/commands/keyboard'
import { getSelectedBrackets } from './services/canvas/bracketSelection'

let tabEpoch = 0

editorService.connectDocument({
  getColorOverrides: documentService.getColorOverrides,
  getHighlights: documentService.getHighlights,
  getBrackets: documentService.getBrackets,
  getPlates: documentService.getPlates,
  getEquipment: documentService.getEquipment,
  getActiveTabId: () => documentService.getState().activeTabId,
  getTabEpoch: () => tabEpoch,
  getDocumentRevision: documentService.getDocumentRevision,
  beginTransientPreview: documentService.beginTransientPreview,
  endTransientPreview: documentService.endTransientPreview,
  setColorOverrides: documentService.setColorOverrides,
  addBracket: documentService.addBracket,
})
registerToolCommands()

type DialogState =
  | { kind: 'settings'; page: 'style' | 'general' | 'presets' }
  | { kind: 'import' }
  | { kind: 'color' }
  | { kind: 'shortcuts' }
  | { kind: 'check'; results: Record<string, string> }
  | { kind: 'properties'; state: ChemicalPropertiesState | null }
  | { kind: 'perspective' }
  | { kind: 'search' }
  | { kind: 'feedback' }
  | { kind: 'officialNmr' }
  | { kind: 'templatePlugins'; pluginId?: string }
  | { kind: 'bracketRotate'; id: string }

const textEditingCommands: Record<string, string> = {
  'edit.copy': 'copy',
  'edit.copyOffice': 'copy',
  'edit.cut': 'cut',
  'edit.undo': 'undo',
  'edit.redo': 'redo',
  'edit.selectAll': 'selectAll',
}

const selectionCopyCommands = new Set(['edit.cut', 'edit.copy', 'edit.copyOffice', 'edit.copySmiles', 'edit.copyImage'])

function App() {
  const updates = getPlatform().updates
  const [leftToolPanel, setLeftToolPanel] = useState<HTMLElement | null>(null)
  const [messages, setMessages] = useState<ToastMessage[]>([])
  const messageSequence = useRef(0)
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const [importPlacement, setImportPlacement] = useState<{ ket: string; tabId: string } | null>(null)
  useEffect(() => {
    if (!importPlacement) return
    const cancel = () => setImportPlacement(null)
    window.addEventListener('moldesign:tool-change', cancel)
    return () => window.removeEventListener('moldesign:tool-change', cancel)
  }, [importPlacement])
  useEffect(() => {
    if (dialog?.kind === 'import') setImportPlacement(null)
  }, [dialog])
  const feedbackTrigger = useRef<HTMLButtonElement | null>(null)
  const propertiesTrigger = useRef<HTMLElement | null>(null)
  const propertiesRequest = useRef<ReturnType<typeof connectPropertiesWindow> | null>(null)
  const nativePropertiesWindowId = useRef<number | null>(null)
  const [nativePropertiesOpen, setNativePropertiesOpen] = useState(false)
  const [stereoRequest, setStereoRequest] = useState<{
    initial: string | null
    resolve: (value: string | null) => void
  } | null>(null)

  const finishStereoGroup = useCallback((value: string | null) => {
    setStereoRequest((request) => {
      request?.resolve(value)
      return null
    })
    if (value) {
      editorService.applyOptions({ showStereoFlags: true })
      documentService.setDocumentStyle({ ...documentService.getDocumentStyle(), showStereoFlags: true })
    }
  }, [])

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ initial: string | null; resolve: (value: string | null) => void }>).detail
      if (!detail) return
      setStereoRequest({ initial: detail.initial, resolve: detail.resolve })
    }
    window.addEventListener('moldesign:stereo-edit', handler)
    return () => window.removeEventListener('moldesign:stereo-edit', handler)
  }, [])

  const disposeProperties = useCallback(() => {
    const request = propertiesRequest.current
    propertiesRequest.current = null
    request?.dispose()
  }, [])

  const closeProperties = useCallback(() => {
    disposeProperties()
    setDialog(null)
    const trigger = propertiesTrigger.current
    propertiesTrigger.current = null
    requestAnimationFrame(() => {
      if (trigger?.isConnected && !trigger.matches(':disabled') && trigger.getClientRects().length) trigger.focus()
      else document.querySelector<HTMLElement>('.menu-hamburger')?.focus()
    })
  }, [disposeProperties])

  useEffect(() => {
    // 原生属性窗与主窗其它对话框解耦：只有工作区回退对话框的 kind 变化才清理请求。
    if (nativePropertiesOpen) return
    if (dialog?.kind !== 'properties') disposeProperties()
  }, [dialog?.kind, disposeProperties, nativePropertiesOpen])
  useEffect(() => {
    const service = getPlatform().propertiesResults
    if (!service) return
    return service.onClosed((windowId) => {
      if (nativePropertiesWindowId.current !== windowId) return
      nativePropertiesWindowId.current = null
      setNativePropertiesOpen(false)
      disposeProperties()
      setDialog((current) => current?.kind === 'properties' ? null : current)
    })
  }, [disposeProperties])
  useEffect(() => disposeProperties, [disposeProperties])
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [experimentalTemplatesOpen, setExperimentalTemplatesOpen] = useState(false)
  const templatePluginServices = getPlatform().templatePlugins
  const [installedTemplatePlugins, setInstalledTemplatePlugins] = useState<TemplatePlugin[]>([])
  const templatePluginRevision = useRef(0)
  const [liveCheckResults, setLiveCheckResults] = useState<Record<string, string>>({})
  const [contextMenu, setContextMenu] = useState<{ hit: HitResult; x: number; y: number } | null>(null)
  const [inlineText, setInlineText] = useState<(InlineTextPosition & { textId?: number; initialHtml?: string }) | null>(null)
  const [selectedText, setSelectedText] = useState<{ textId: number; left: number; top: number } | null>(null)
  /** 从菜单／更多功能打开文字格式横框；只显示工具，不执行格式命令。 */
  const [textToolbarOpen, setTextToolbarOpen] = useState(false)
  /** 符号面板全局只开一份；两个文字横框共享同一开关，避免一次点击出现两个面板。 */
  const [symbolsOpen, setSymbolsOpen] = useState(false)
  const [atomLabelEdit, setAtomLabelEdit] = useState<AtomLabelEdit | null>(null)
  const { windows: nmrWindows, closeOnEscape, actions: nmrActions } = useNmrWindows()
  const suppressAtomDblclickRef = useRef(false)
  const [, setToolRevision] = useState(0)
  const pendingOleSessionRef = useRef<string | null>(null)
  const stoppedRecovery = useRef(false)
  useEffect(() => {
    stoppedRecovery.current = false
    const unsubscribe = bindDocumentLifecycle(getPlatform().lifecycle)
    return () => {
      stoppedRecovery.current = true
      recoveryService.resolve({ action: 'later' })
      getActiveAutosave()?.stop()
      setActiveAutosave(null)
      unsubscribe?.()
    }
  }, [])
  const engineVersionChecked = useRef(false)
  const initializedDraft = useRef(false)
  const startupComplete = useRef(false)
  const previousTool = useRef<ReturnType<typeof editorService.currentToolState> | null>(null)
  const documentState = useDirtyState()
  const activeTabId = documentState.activeTabId
  useEffect(() => {
    tabEpoch += 1
    setExperimentalTemplatesOpen(false)
    setImportPlacement((current) => current && current.tabId !== activeTabId ? null : current)
    setDialog((current) => current?.kind === 'import' ? null : current)
  }, [activeTabId])
  const { initialTab, readyTabs, setReadyTabs, mountedTabs, connectContainer } = useEditorTabs(activeTabId, documentState.tabs)
  const isReady = readyTabs.has(activeTabId)
  const viewport = useRenderViewport(activeTabId, isReady)
  const zoom = viewport.zoom
  const [tabContextMenu, setTabContextMenu] = useState<{ tabId: string; x: number; y: number } | null>(null)

  const pushMessage = useCallback((text: string, level: ToastLevel = 'error', ttl?: number, action?: ToastAction) => {
    const id = messageSequence.current + 1
    messageSequence.current = id
    // 最多同时显示 3 条，新的追加在后面；旧消息被挤出而不是覆盖。
    setMessages((current) => [...current.slice(-2), { id, level, text, action }])
    const timeout = ttl ?? (level === 'info' ? 4000 : 0)
    if (timeout > 0) {
      window.setTimeout(() => setMessages((current) => current.filter((message) => message.id !== id)), timeout)
    }
    return id
  }, [])

  const dismissMessage = (id: number) => {
    setMessages((current) => current.filter((message) => message.id !== id))
  }

  const handleDocumentError = useCallback((error: unknown) => {
    pushMessage(`文档操作失败：${localizeEditorError(error)}`, 'error')
  }, [pushMessage])

  useEffect(() => {
    if (!templatePluginServices) return
    let disposed = false
    const refresh = () => {
      const revision = ++templatePluginRevision.current
      void templatePluginServices.list().then((plugins) => {
        if (!disposed && revision === templatePluginRevision.current) setInstalledTemplatePlugins(plugins)
      }).catch((error) => { if (!disposed) handleDocumentError(error) })
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      disposed = true
      window.removeEventListener('focus', refresh)
    }
  }, [handleDocumentError, templatePluginServices])

  const updateTemplatePlugins = (plugins: TemplatePlugin[]) => {
    templatePluginRevision.current += 1
    setInstalledTemplatePlugins(plugins)
  }
  const installedPlugins = useMemo<Command[]>(() => installedTemplatePlugins.map((plugin) => ({
    id: `plugin.${plugin.id}`,
    title: plugin.name,
    menuPath: ['menu.plugins'],
    icon: 'template-lib',
    run: () => setDialog({ kind: 'templatePlugins', pluginId: plugin.id }),
  })), [installedTemplatePlugins])
  const pluginCommands = useMemo(() => installedPlugins.filter((_, index) => installedTemplatePlugins[index].enabled),
    [installedPlugins, installedTemplatePlugins])

  const refreshTool = useCallback(() => setToolRevision((value) => value + 1), [])

  const commitInlineText = useCallback((session: NonNullable<typeof inlineText>, content: { text: string; html: string }) => {
    if (!content.text.trim()) return
    if (session.textId !== undefined) editorService.updateText(session.textId, content)
    else editorService.createTextAtClientPoint(session.clientX, session.clientY, content)
  }, [])

  /**
   * 对选中的单个文字对象执行格式命令时，先进入与工具栏相同的行内编辑，再套用命令；
   * 菜单、更多功能和两条文字横框因此共用同一目标处理。正在编辑或没有文字目标时直接执行，
   * 由命令层给出禁用／提示。
   */
  const runTextAction = useCallback((action: () => void) => {
    if (inlineText || !selectedText) {
      action()
      return
    }
    const session = editorService.textEditSession(selectedText.textId)
    const canvas = document.querySelector('.canvas-region')!.getBoundingClientRect()
    setInlineText({ textId: selectedText.textId, initialHtml: session.html, clientX: session.clientX, clientY: session.clientY, left: session.clientX - canvas.left, top: session.clientY - canvas.top })
    requestAnimationFrame(() => {
      const editable = document.querySelector('.inline-text-editor [contenteditable="true"]')
      if (!editable) return
      const range = document.createRange()
      range.selectNodeContents(editable)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      action()
    })
  }, [inlineText, selectedText])

  const executeAction = useCallback((command: Command, trigger?: HTMLButtonElement) => {
    const textEditing = isTextEditingField(document.activeElement)
    const textCommand = textEditingCommands[command.id]
    if (textEditing && textCommand) {
      document.execCommand(textCommand)
      return
    }
    const canvasCommand = command.id.startsWith('edit.')
      || command.id.startsWith('view.zoom')
      || ['structure.layout', 'structure.aromatize', 'structure.dearomatize'].includes(command.id)
    const textPaste = command.id === 'edit.paste' && textEditing
    if (canvasCommand && !textPaste && shouldBlockCanvasCommand(document.activeElement, document)) return
    if (!commandAvailable(command) || (!isReady && command.id !== 'file.open')) return
    if (selectionCopyCommands.has(command.id)) {
      const engineSelection = editorService.hasSelection()
      const hasSelection = command.id === 'edit.cut' ? engineSelection : engineSelection || getSelectedBrackets().length > 0
      if (!hasSelection) {
        emitShellEvent('document:notice', { message: message(command.id === 'edit.cut' ? 'edit.noSelectionCut' : 'edit.noSelectionCopy') })
        return
      }
    }
    const isTextFormatCommand = command.id.startsWith('text.') && command.id !== 'text.format'
    if (command.enabled?.() === false) {
      // 原生菜单项不会随界面状态禁用；快捷键或原生菜单触发时明确提示所需编辑状态。
      if (isTextFormatCommand) emitShellEvent('document:notice', { message: message('shell.editTextFirst') })
      return
    }
    if (command.id === 'help.feedback') feedbackTrigger.current = trigger ?? null
    if (command.id === 'structure.compute') propertiesTrigger.current = trigger ?? null
    try {
      const action = () => command.run()
      void Promise.resolve(isTextFormatCommand ? runTextAction(action) : action())
        .then(() => {
          refreshTool()
        })
        .catch(handleDocumentError)
    } catch (error) {
      handleDocumentError(error)
    }
  }, [handleDocumentError, isReady, refreshTool, runTextAction])

  const closeFeedback = useCallback((restoreFocus = true) => {
    setDialog(null)
    const trigger = feedbackTrigger.current
    feedbackTrigger.current = null
    if (!restoreFocus) return
    requestAnimationFrame(() => {
      if (trigger?.isConnected && !trigger.disabled) trigger.focus()
      else document.querySelector<HTMLElement>('[data-toolbar-trigger="overflow"]')?.focus()
    })
  }, [])

  useEffect(() => {
    setInlineText(null)
    setSelectedText(null)
    setTextToolbarOpen(false)
    setSymbolsOpen(false)
  }, [activeTabId])

  // 结束行内编辑（Enter、Esc、点外部或提交）时收起符号面板；用户主动打开的文字横框保留。
  useEffect(() => {
    if (!inlineText) setSymbolsOpen(false)
  }, [inlineText])

  // 没有文字目标时收起符号面板，避免下次选中对象时残留。
  useEffect(() => {
    if (!inlineText && !selectedText && !textToolbarOpen) setSymbolsOpen(false)
  }, [inlineText, selectedText, textToolbarOpen])

  useEffect(() => {
    if (!isReady || inlineText || dialog) {
      setSelectedText(null)
      return
    }
    const update = () => {
      const focused = document.activeElement
      if (isTextEditingField(focused) && !focused?.closest('.text-format-float')) {
        setSelectedText(null)
        return
      }
      const selection = editorService.selection()
      const textIds = selection.texts ?? []
      const hasOtherTargets = Object.entries(selection).some(([key, ids]) => key !== 'texts' && Array.isArray(ids) && ids.length > 0)
      if (textIds.length !== 1 || hasOtherTargets) {
        setSelectedText(null)
        return
      }
      const textId = textIds[0]
      const session = editorService.textEditSession(textId)
      const canvas = document.querySelector('.canvas-region')?.getBoundingClientRect()
      if (!canvas) return
      setSelectedText({ textId, left: session.clientX - canvas.left, top: session.clientY - canvas.top - 48 })
    }
    let frame = 0
    const deferred = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(update)
    }
    window.addEventListener('moldesign:selection-change', deferred)
    document.addEventListener('pointerup', deferred)
    document.addEventListener('focusin', update)
    update()
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('moldesign:selection-change', deferred)
      document.removeEventListener('pointerup', deferred)
      document.removeEventListener('focusin', update)
    }
  }, [activeTabId, dialog, inlineText, isReady])

  const executeActionRef = useRef(executeAction)
  const readyTabsRef = useRef(readyTabs)
  useEffect(() => {
    executeActionRef.current = executeAction
    readyTabsRef.current = readyTabs
  })

  useEffect(() => {
    documentService.configure({
      onError: (text, conflict) => pushMessage(text, 'error', 0, conflict ? {
        label: message('document.targetOccupied.switch', '切换到该标签'),
        onActivate: () => {
          void documentService.activateOccupiedTarget(conflict.target, conflict.holderTabId)
        },
      } : undefined),
    })
    const unsubscribeMenu = getPlatform().window.onMenuAction((commandId) => {
      if (commandId === 'discard-drafts-and-close') {
        void (async () => {
          await getActiveAutosave()?.removeSessionDrafts()
          await getPlatform().window.setDirty(false)
          await getPlatform().window.windowControl('close')
        })().catch(handleDocumentError)
        return
      }
      const command = findCommand(commandId)
      if (command) executeActionRef.current(command)
    })
    const unsubscribeOpenWith = getDocumentFiles().onOpen((ref) => {
      void documentService.openReference(ref).catch(handleDocumentError)
    })
    const unsubscribeOleSession = getPlatform().office?.onOleSession((sessionId) => {
      if (startupComplete.current && readyTabsRef.current.size > 0) {
        void documentService.activateOleSession(sessionId)
          .then((active) => active ? oleDocumentService.open(sessionId) : undefined)
          .catch(handleDocumentError)
      } else {
        pendingOleSessionRef.current = sessionId
      }
    }) ?? (() => undefined)
    void getPlatform().window.notifyReady().catch(handleDocumentError)

    const subscriptions = [
      subscribeShellEvent('settings:open', (payload) => {
        setDialog({ kind: 'settings', page: payload?.page ?? 'general' })
      }),
      subscribeShellEvent('import:open', () => setDialog({ kind: 'import' })),
    subscribeShellEvent('bracket:rotate', (payload) => {
      if (payload && typeof payload.id === 'string') setDialog({ kind: 'bracketRotate', id: payload.id })
    }),
      subscribeShellEvent('color:open', () => setDialog({ kind: 'color' })),
      subscribeShellEvent('text:style', ({ property, value }) => {
        try {
          editorService.applyTextStyle(property, value)
        } catch (error) {
          handleDocumentError(error)
        }
      }),
      subscribeShellEvent('text:format:open', () => setTextToolbarOpen(true)),
      subscribeShellEvent('symbols:toggle', () => setSymbolsOpen((open) => !open)),
      subscribeShellEvent('shortcuts:open', () => setDialog({ kind: 'shortcuts' })),
      subscribeShellEvent('check:open', (results) => setDialog({ kind: 'check', results })),
      subscribeShellEvent('properties:open', () => {
        disposeProperties()
        propertiesTrigger.current ??= document.activeElement instanceof HTMLElement ? document.activeElement : null
        const native = getPlatform().propertiesResults
        // Reserve the native route before the first render, including while its page loads.
        setDialog({ kind: 'properties', state: null })
        setNativePropertiesOpen(Boolean(native))
        let latestState: ChemicalPropertiesState | null = null
        const request = connectPropertiesWindow((state) => {
          if (propertiesRequest.current !== request) return
          latestState = state
          setDialog((current) => current?.kind === 'properties' ? { kind: 'properties', state } : current)
          const windowId = nativePropertiesWindowId.current
          if (windowId !== null) void getPlatform().propertiesResults?.update(windowId, state).catch(() => undefined)
        })
        propertiesRequest.current = request
        if (native) {
          const previous = nativePropertiesWindowId.current
          nativePropertiesWindowId.current = null
          if (previous !== null) void native.close(previous).catch(() => undefined)
          void native.open({ state: null, locale: sessionLocale() }).then(({ windowId }) => {
            if (propertiesRequest.current !== request) {
              // 快速重开：第一次窗口已经创建但请求已过期，关闭它，不能留下第二扇窗。
              void native.close(windowId).catch(() => undefined)
              return
            }
            nativePropertiesWindowId.current = windowId
            if (latestState) void native.update(windowId, latestState)
          }, (error) => {
            if (propertiesRequest.current !== request) return
            // 原生结果页加载失败：关闭失败窗口后在工作区回退显示同一次请求结果。
            setNativePropertiesOpen(false)
            setDialog((current) => current?.kind === 'properties'
              ? { kind: 'properties', state: latestState }
              : current)
            const detail = error instanceof Error ? error.stack ?? error.message : String(error)
            void getPlatform().window.writeDiagnostic(`properties-result:open failed: ${detail}`).catch(() => undefined)
            pushMessage(message('properties.nativeLoadFailed', '基本属性独立窗口未能加载，结果已在工作区打开。'), 'warning')
          })
        }
        void request.request()
      }),
      subscribeShellEvent('perspective:open', () => setDialog({ kind: 'perspective' })),
      subscribeShellEvent('search:open', () => setDialog({ kind: 'search' })),
      subscribeShellEvent('feedback:open', () => setDialog({ kind: 'feedback' })),
      subscribeShellEvent('office:copy-result', ({ result }) => {
        if (result === 'static') {
          pushMessage('当前无法使用 OLE 编辑，本次已复制为静态矢量图，双击不能编辑。', 'warning')
        } else if (result === 'ole') {
          pushMessage('已复制可编辑对象', 'info')
        } else if (result === 'internal') {
          pushMessage('已复制应用内结构', 'info')
        } else {
          pushMessage('已复制 SMILES 文本', 'info')
        }
      }),
    subscribeShellEvent('templates:open', () => {
      setExperimentalTemplatesOpen(false)
      setTemplatesOpen((open) => !open)
    }),
    subscribeShellEvent('experimental-templates:open', () => {
      setTemplatesOpen(false)
      setExperimentalTemplatesOpen((open) => !open)
    }),
      subscribeShellEvent('official-nmr:open', () => setDialog({ kind: 'officialNmr' })),
      subscribeShellEvent('template-plugins:open', () => setDialog({ kind: getPlatform().templatePlugins ? 'templatePlugins' : 'officialNmr' })),
      subscribeShellEvent('templates:save', () => {
        void templateService.saveSelection()
          .then(() => {
            setExperimentalTemplatesOpen(false)
            setTemplatesOpen(true)
            requestAnimationFrame(() => window.dispatchEvent(new Event('templates-changed')))
          })
          .catch(handleDocumentError)
      }),
      subscribeShellEvent('grid:toggle', () => documentService.setGridEnabled(!documentService.getState().grid)),
      subscribeShellEvent('document:changed', (payload) => {
        if (payload.message) pushMessage(payload.message, 'warning')
      }),
      subscribeShellEvent('document:notice', ({ message }) => pushMessage(message, 'info')),
      subscribeShellEvent('history:status', (payload) => {
        const message = payload.message
        if (!message) return
        pushMessage(message, 'info', 1500)
      }),
    ]
    return () => {
      unsubscribeMenu()
      unsubscribeOpenWith()
      unsubscribeOleSession()
      subscriptions.forEach((unsubscribe) => unsubscribe())
    }
  }, [disposeProperties, handleDocumentError, pushMessage])

  const hotspotMarker = useRef<HTMLSpanElement>(null)
  const openAtomEditor = useCallback((event: MouseEvent, atomId: number) => {
    event.preventDefault()
    event.stopPropagation()
    suppressAtomDblclickRef.current = true
    setAtomLabelEdit({
      atomId,
      tabId: activeTabId,
      initialLabel: editorService.atomLabel(atomId),
      displayLabel: editorService.editableAtomLabel(atomId),
      initialStyle: documentService.getColorOverrides().atomLabels?.[atomId] ?? {},
      clientX: event.clientX,
      clientY: event.clientY,
    })
  }, [activeTabId])

  useEffect(() => {
    const drawing = drawingInput(openAtomEditor, hotspotMarker.current)
    const keyDown = (event: KeyboardEvent) => {
      const active = document.activeElement
      const modal = hasModalDialog(document)
      if (isComposingKeyboardEvent(event)) {
        if (modal) {
          event.stopPropagation()
          if (event.code === 'Escape') event.stopImmediatePropagation()
        }
        return
      }
      const textInput = isTextEditingField(active)
      const platform = getPlatform().keyPlatform ?? 'web'
      const recovery = Boolean(recoveryService.getSnapshot())
      const commandId = matchKeyboardCommand(event, { platform, textInput, modal, recovery, skipDrawing: true })
      if (commandId) {
        drawing.reset()
        event.preventDefault()
        event.stopPropagation()
        executeAction(commandById(commandId))
        return
      }
      if (platform === 'web' && (event.ctrlKey || event.metaKey) && !event.altKey && event.code === 'KeyM') {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      if (textInput) return
      if (modal) {
        const controlKey = event.code === 'Tab' || event.code === 'Enter' || event.code === 'Space' || event.code === 'Escape'
          || event.code.startsWith('Arrow') || ['Home', 'End', 'PageUp', 'PageDown'].includes(event.code)
        if (controlKey) return
        event.preventDefault()
        event.stopPropagation()
        return
      }
      if (recovery) return
      if (isReady && !dialog && !documentState.busy && !inlineText && !atomLabelEdit) {
        try {
          drawing.handle(event, id => executeAction(commandById(id)))
        } catch (error) {
          drawing.reset()
          handleDocumentError(error)
        }
        if (event.defaultPrevented) return
      }
      if (event.code === 'Space' && !event.repeat) {
        // Space 是画布抓手（画布类应用的通行约定），但焦点在输入框/下拉/按钮/对话框/右键菜单时，
        // 它属于控件自身的键盘操作，必须放行（按钮仍可用 Enter 或 Space 激活）。
        const active = document.activeElement
        if (active instanceof Element && active.closest('input, textarea, select, [contenteditable="true"], button, a, [role="button"], [role="dialog"], .context-menu')) return
        event.preventDefault()
        previousTool.current = editorService.currentToolState()
        editorService.selectTool('hand')
        refreshTool()
      } else if (event.code === 'Escape') {
        // 统一 Esc 优先级：菜单／元素弹层 → 真模态 → 焦点 NMR 窗口 → 画布回矩形选择
        if (document.querySelector('.context-menu, .nmr-export-dropdown, .full-menu-popup, .toolbar-dropdown, .element-picker-popover, .tool-children-popover, .arrow-kind-popover, .template-experimental-panel, [data-holding-tool]')) return
        if (dialog) return
        if (closeOnEscape()) {
          event.preventDefault()
          event.stopPropagation()
          return
        }
        editorService.selectTool('select', 'rectangle')
        refreshTool()
      }
    }
    const keyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space' && previousTool.current) {
        event.preventDefault()
        const previous = previousTool.current
        editorService.selectTool(previous.tool, previous.opts, previous.activeToolId)
        previousTool.current = null
        refreshTool()
      }
    }
    const guardClipboard = (event: ClipboardEvent) => {
      const target = event.target as Element | null
      if (target?.closest('[data-cliparea]')) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    const showToolError = (event: Event) => pushMessage((event as CustomEvent<string>).detail, 'warning')
    // 工具面板按钮点完即失焦：既让 Space 恢复为画布抓手，又保留键盘用户 Tab 到按钮后 Space 的激活语义。
    const blurToolButton = (event: PointerEvent) => {
      const target = event.target as Element | null
      if (!target?.closest('.left-tool-panel, .right-element-panel, .bottom-view-bar')) return
      const button = target.closest('button')
      if (button instanceof HTMLElement) button.blur()
    }
    window.addEventListener('wheel', drawing.reset, true)
    window.addEventListener('resize', drawing.reset)
    window.addEventListener('pointermove', drawing.move, true)
    window.addEventListener('pointerdown', drawing.reset, true)
    window.addEventListener('blur', drawing.reset)
    window.addEventListener('keydown', keyDown, true)
    window.addEventListener('keyup', keyUp)
    window.addEventListener('copy', guardClipboard, true)
    window.addEventListener('cut', guardClipboard, true)
    window.addEventListener('pointerup', blurToolButton, true)
    window.addEventListener('moldesign:tool-error', showToolError)
    return () => {
      drawing.reset()
      window.removeEventListener('wheel', drawing.reset, true)
      window.removeEventListener('resize', drawing.reset)
      window.removeEventListener('pointermove', drawing.move, true)
      window.removeEventListener('pointerdown', drawing.reset, true)
      window.removeEventListener('blur', drawing.reset)
      window.removeEventListener('keydown', keyDown, true)
      window.removeEventListener('keyup', keyUp)
      window.removeEventListener('copy', guardClipboard, true)
      window.removeEventListener('cut', guardClipboard, true)
      window.removeEventListener('pointerup', blurToolButton, true)
      window.removeEventListener('moldesign:tool-error', showToolError)
    }
  }, [dialog, closeOnEscape, executeAction, refreshTool, pushMessage, isReady, documentState.busy, inlineText, atomLabelEdit, openAtomEditor, handleDocumentError])

  useEffect(() => {
    if (!isReady) return
    const check = () => scheduleStructureCheck(setLiveCheckResults, (message) => pushMessage(`结构检查失败：${message}`, 'error'))
    const unsubscribe = editorService.onChange(check)
    check()
    return () => {
      unsubscribe()
      cancelStructureCheck()
    }
  }, [activeTabId, isReady, pushMessage])

  useEffect(() => {
    const handleTextPointer = (event: PointerEvent) => {
      const target = event.target as Element
      if (target.closest('.canvas-region')) editorService.setLastCanvasPoint(event.clientX, event.clientY)
      if (event.button !== 0 || target.closest('.inline-text-editor, .text-format-tools')) return
      if (inlineText && !target.closest('.command-zones, .full-menu')) {
        const editable = document.querySelector('.inline-text-editor [contenteditable="true"]')
        try {
          commitInlineText(inlineText, { text: editable?.textContent ?? '', html: editable?.innerHTML ?? '' })
        } catch (error) {
          handleDocumentError(error)
        }
        setInlineText(null)
      }
      if (editorService.currentToolId() !== 'text') return
      const canvas = target.closest('.canvas-region')
      if (!canvas) return
      event.preventDefault()
      event.stopPropagation()
      const bounds = canvas.getBoundingClientRect()
      const textId = editorService.findTextId(event)
      if (textId === null && target.closest('[data-ketcher-editor]')) {
        const atomId = editorService.findLabelAtomId(event)
        if (atomId !== null) {
          openAtomEditor(event, atomId)
          return
        }
      }
      const existing = textId === null ? null : editorService.textEditSession(textId)
      setInlineText({
        clientX: existing?.clientX ?? event.clientX,
        clientY: existing?.clientY ?? event.clientY,
        left: (existing?.clientX ?? event.clientX) - bounds.left,
        top: (existing?.clientY ?? event.clientY) - bounds.top,
        textId: existing && textId !== null ? textId : undefined,
        initialHtml: existing?.html,
      })
    }
    document.addEventListener('pointerdown', handleTextPointer, true)
    return () => document.removeEventListener('pointerdown', handleTextPointer, true)
  }, [commitInlineText, handleDocumentError, inlineText, openAtomEditor])

  useEffect(() => {
    let lastAtomClick: { time: number; atomId: number } | null = null
    const handleAtomClick = (event: PointerEvent) => {
      if (event.button !== 0) return
      if (!(event.target as Element).closest('[data-ketcher-editor]')) return
      const toolId = editorService.currentToolId()
      if (!toolId.startsWith('select') && !toolId.startsWith('template')) return
      const atomId = editorService.findLabelAtomId(event)
      if (atomId === null) {
        lastAtomClick = null
        return
      }
      const now = performance.now()
      // 双击用"两次 click"自己判定：Ketcher 在两次点击之间会重绘原子，
      // 浏览器原生 dblclick 有时不派发（实测 Playwright 与部分 Chromium 版本均如此）。
      if (lastAtomClick && lastAtomClick.atomId === atomId && now - lastAtomClick.time < 400) {
        lastAtomClick = null
        openAtomEditor(event, atomId)
        return
      }
      lastAtomClick = { time: now, atomId }
    }
    const editExistingText = (event: MouseEvent) => {
      // “右键 → 原子属性…”走原生属性框：合成 dblclick 期间绝不进入自定义标签编辑
      if (isNativeAtomPropsDispatch()) return
      // 原子标签编辑器已打开时，拦掉 Ketcher 原生原子属性框
      if (suppressAtomDblclickRef.current) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      if (!(event.target as Element).closest('[data-ketcher-editor]')) return
      if (!editorService.currentToolId().startsWith('select:')) return
      const textId = editorService.findTextId(event)
      if (textId === null) return
      const canvas = document.querySelector('.canvas-region')!.getBoundingClientRect()
      const existing = editorService.textEditSession(textId)
      setInlineText({ textId, initialHtml: existing.html, clientX: existing.clientX, clientY: existing.clientY, left: existing.clientX - canvas.left, top: existing.clientY - canvas.top })
    }
    document.addEventListener('pointerdown', handleAtomClick, true)
    document.addEventListener('dblclick', editExistingText, true)
    return () => {
      document.removeEventListener('pointerdown', handleAtomClick, true)
      document.removeEventListener('dblclick', editExistingText, true)
    }
  }, [openAtomEditor])

  // 原子标签编辑关闭后解除对原生 dblclick 的拦截
  useEffect(() => {
    if (!atomLabelEdit) suppressAtomDblclickRef.current = false
  }, [atomLabelEdit])

  // 切标签只允许取消原子标签编辑，绝不允许把同数字 atom id 提交到另一篇文档
  useEffect(() => {
    if (atomLabelEdit && atomLabelEdit.tabId !== activeTabId) {
      setAtomLabelEdit(null)
    }
  }, [activeTabId, atomLabelEdit])

  useEffect(() => {
    const handleBoldPointer = (event: PointerEvent) => {
      if (event.button !== 0 || editorService.currentToolId() !== 'bond.bold') return
      const target = event.target as Element
      if (!target.closest('[data-ketcher-editor]')) return
      const editor = editorService.get()?.editor
      if (!editor) return
      const bondId = findBondIdAtEvent(editor, event)
      if (bondId === null) return
      event.preventDefault()
      event.stopPropagation()
      documentService.toggleBoldBonds([bondId])
    }
    document.addEventListener('pointerdown', handleBoldPointer, true)
    return () => document.removeEventListener('pointerdown', handleBoldPointer, true)
  }, [])

  // 画完对象后切到选择工具时自动选中刚画的部分（B3）
  const lastDrawnRef = useRef<{ atoms: number[]; bonds: number[] } | null>(null)
  useEffect(() => {
    let knownAtoms = new Set<number>()
    let knownBonds = new Set<number>()
    let unsubscribe: (() => void) | null = null
    let timer = 0
    const snapshot = () => {
      const struct = editorService.get()?.editor.struct()
      if (!struct) return null
      knownAtoms = new Set(struct.atoms.keys())
      knownBonds = new Set(struct.bonds.keys())
      return struct
    }
    let previousToolId = ''
    const onToolChange = () => {
      const toolId = editorService.currentToolId()
      const wasSelecting = previousToolId.startsWith('select')
      previousToolId = toolId
      const drawn = lastDrawnRef.current
      if (!drawn || wasSelecting || !toolId.startsWith('select')) return
      const struct = editorService.get()?.editor.struct()
      if (!struct) return
      const atoms = drawn.atoms.filter((id) => struct.atoms.has(id))
      const bonds = drawn.bonds.filter((id) => struct.bonds.has(id))
      lastDrawnRef.current = null
      if (atoms.length === 0 && bonds.length === 0) return
      editorService.get()?.editor.selection({ atoms, bonds })
    }
    const attach = () => {
      if (!editorService.get()) return false
      snapshot()
      unsubscribe = editorService.onChange(() => {
        const struct = editorService.get()?.editor.struct()
        if (!struct) return
        const newAtoms = [...struct.atoms.keys()].filter((id) => !knownAtoms.has(id))
        const newBonds = [...struct.bonds.keys()].filter((id) => !knownBonds.has(id))
        if (newAtoms.length === 0 && newBonds.length === 0) return
        // 只要画布因为"新增对象"而增长就记下来（Ketcher 画完键可能自动切回 select，
        // 因此不能按当前工具判断）；打开文档走 withSuppressedChanges，不会误记。
        lastDrawnRef.current = { atoms: newAtoms, bonds: newBonds }
        knownAtoms = new Set(struct.atoms.keys())
        knownBonds = new Set(struct.bonds.keys())
      })
      window.addEventListener('moldesign:tool-change', onToolChange)
      return true
    }
    // 编辑器实例由标签页异步创建：未就绪时 onChange 会抛错，先等它就绪
    if (!attach()) {
      timer = window.setInterval(() => {
        if (!attach()) return
        window.clearInterval(timer)
      }, 200)
    }
    return () => {
      if (timer) window.clearInterval(timer)
      unsubscribe?.()
      window.removeEventListener('moldesign:tool-change', onToolChange)
    }
  }, [])


  useEffect(() => {
    if (!tabContextMenu) return
    const closeOnPointer = (event: PointerEvent) => {
      const target = event.target as Element | null
      if (!target?.closest('.tab-context-menu')) setTabContextMenu(null)
    }
    const closeOnKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTabContextMenu(null)
    }
    document.addEventListener('pointerdown', closeOnPointer, true)
    window.addEventListener('keydown', closeOnKey, true)
    return () => {
      document.removeEventListener('pointerdown', closeOnPointer, true)
      window.removeEventListener('keydown', closeOnKey, true)
    }
  }, [tabContextMenu])

  useEffect(() => {
    let lastUpdate = 0
    const trackPointer = (event: PointerEvent) => {
      const now = performance.now()
      if (now - lastUpdate < 40 || !(event.target as Element).closest('.canvas-region')) return
      lastUpdate = now
      editorService.setLastCanvasPoint(event.clientX, event.clientY)
    }
    document.addEventListener('pointermove', trackPointer, true)
    return () => document.removeEventListener('pointermove', trackPointer, true)
  }, [])

  useEffect(() => {
    const openAt = (target: Element, event: MouseEvent) => {
      const hit = contextHit(target, event)
      selectExclusively(hit)
      setContextMenu({ hit, x: event.clientX, y: event.clientY })
    }
    const stopLongPress = bindTouchContextMenu(document, (target) =>
      !!target.closest('[data-ketcher-editor], .mold-bracket-layer') &&
      editorService.currentToolId().startsWith('select') && !editorService.isTextEditing(), openAt)
    const handleContextMenu = (event: MouseEvent) => {
      const target = event.target as Element
      if (!target.closest('[data-ketcher-editor], .mold-bracket-layer')) {
        setContextMenu(null)
        return
      }
      event.preventDefault()
      event.stopPropagation()
      openAt(target, event)
    }
    const closeOnPointerDown = (event: PointerEvent) => {
      if (!(event.target as Element).closest('.context-menu')) setContextMenu(null)
    }
    document.addEventListener('contextmenu', handleContextMenu, true)
    document.addEventListener('pointerdown', closeOnPointerDown, true)
    return () => {
      document.removeEventListener('contextmenu', handleContextMenu, true)
      stopLongPress()
      document.removeEventListener('pointerdown', closeOnPointerDown, true)
    }
  }, [])

  useEffect(() => {
    const updateCommands = () => window.dispatchEvent(new Event('moldesign:selection-change'))
    document.addEventListener('pointerup', updateCommands)
    return () => document.removeEventListener('pointerup', updateCommands)
  }, [])

  useEffect(() => {
    const write = (message: string) => {
      if (localStorage.getItem('moldesign:diagnostics') === '1') void getPlatform().window.writeDiagnostic(message).catch(() => undefined)
    }
    const error = (event: ErrorEvent) => write(event.error?.stack ?? event.message)
    const rejection = (event: PromiseRejectionEvent) => write(event.reason?.stack ?? String(event.reason))
    window.addEventListener('error', error)
    window.addEventListener('unhandledrejection', rejection)
    return () => {
      window.removeEventListener('error', error)
      window.removeEventListener('unhandledrejection', rejection)
    }
  }, [])



  return (
    <main className="mol-shell">
      <span ref={hotspotMarker} className="drawing-hotspot" hidden aria-hidden="true" />
      <TitleBar
        tabs={documentState.tabs}
        activeId={activeTabId}
        onActivate={(id) => void documentService.activateDocument(id).then((ok) => {
          if (!ok && documentService.getState().busy) pushMessage(message('document.busySwitch'), 'info')
        }).catch(handleDocumentError)}
        onClose={(id) => void documentService.closeDocument(id).catch(handleDocumentError)}
        onTabContextMenu={(id, x, y) => setTabContextMenu({ tabId: id, x, y })}
        onNew={() => void documentService.createDocumentTab().catch(handleDocumentError)}
        onOpen={() => executeAction(commandById('file.open'))}
      />
      <MenuBar
        onRun={executeAction}
        pluginCommands={pluginCommands}
        installedPlugins={installedPlugins}
        textFormatToolbar={isReady ? (
          <TextFormatToolbar
            variant="inline"
            editing={Boolean(inlineText)}
            symbolsOpen={false}
            onSymbols={() => setSymbolsOpen((open) => !open)}
            onRun={(command) => runTextAction(() => executeAction(command))}
            onStyle={(property, value) => runTextAction(() => emitShellEvent('text:style', { property, value }))}
          />
        ) : undefined}
      />
      <div className="shell-workspace">
        <LeftToolBar experimentalOpen={experimentalTemplatesOpen} onChange={refreshTool} panelRef={updates ? setLeftToolPanel : undefined} />
        <section className={`canvas-region ${documentState.grid ? 'grid-enabled' : ''}`} data-testid="editor-workspace">
          <EditorWorkspace>
          {[...mountedTabs].map((tabId) => (
            <ErrorBoundary key={tabId} onError={(message) => pushMessage(`标签页渲染失败：${message}`, 'error')}>
            <EditorTab
              id={tabId}
              active={tabId === activeTabId}
              brackets={tabId === activeTabId ? documentState.brackets : []}
              plates={tabId === activeTabId ? documentState.plates ?? [] : []}
              equipment={tabId === activeTabId ? documentState.equipment ?? [] : []}
              activeToolId={editorService.currentToolId()}
              containerRef={(element) => connectContainer(tabId, element)}
              onInit={(id, ketcher, container) => {
                documentService.registerEditor(id, ketcher, container)
                setReadyTabs((current) => new Set([...current, id]))
                requestAnimationFrame(() => {
                  const missingCommands = editorService.verifyEditorCommandSurface()
                  if (missingCommands.length > 0) {
                    pushMessage(`编辑器命令入口缺失：${missingCommands.join('、')}，请检查 Ketcher 版本兼容性`, 'warning')
                  }
                  // 版本哨兵：只提示一次，与缺 testid 共用同一提示通道，不阻塞启动。
                  if (!engineVersionChecked.current) {
                    engineVersionChecked.current = true
                    const versionIssue = verifyEngineVersion()
                    if (versionIssue) pushMessage(versionIssue, 'warning')
                  }
                })
                if (id === initialTab && !initializedDraft.current) {
                  initializedDraft.current = true
                  void (async () => {
                    const store = createIndexedDbDraftStore()
                    // An embedded editor has one host-supplied target. Recovery stays in ordinary windows.
                    if (!getPlatform().office?.isOleWindow) await restoreCrashRecovery(store)
                    if (stoppedRecovery.current) return
                    setActiveAutosave(startAutosave({ store }))
                    await documentService.initialize()
                    startupComplete.current = true
                    const sessionId = pendingOleSessionRef.current
                    if (sessionId) {
                      pendingOleSessionRef.current = null
                      if (await documentService.activateOleSession(sessionId)) await oleDocumentService.open(sessionId)
                    }
                  })().catch(handleDocumentError)
                }
                refreshTool()
              }}
              onError={(message) => pushMessage(localizeEditorError(message), 'error')}
            />
            </ErrorBoundary>
          ))}
          </EditorWorkspace>
          {isReady && <GridLayer enabled={documentState.grid} />}
          {isReady && !dialog && !inlineText && !atomLabelEdit && !documentState.busy && <ChargeControl key={activeTabId} tabId={activeTabId} />}
          {(inlineText || selectedText || textToolbarOpen) && !atomLabelEdit && !dialog && (() => {
            const raw = inlineText
              ? { left: inlineText.left, top: inlineText.top - 48 }
              : selectedText
                ? { left: selectedText.left, top: selectedText.top }
                : { left: 24, top: 12 }
            const canvasWidth = document.querySelector('.canvas-region')?.clientWidth ?? window.innerWidth
            const position = { left: Math.max(8, Math.min(raw.left, canvasWidth - 460)), top: Math.max(8, raw.top) }
            return <TextFormatToolbar
              position={position}
              editing={Boolean(inlineText)}
              symbolsOpen={symbolsOpen}
              onSymbols={() => setSymbolsOpen((open) => !open)}
              onRun={(command) => runTextAction(() => executeAction(command))}
              onStyle={(property, value) => runTextAction(() => emitShellEvent('text:style', { property, value }))}
              onDismiss={inlineText ? undefined : () => {
                editorService.get()?.editor.selection(null)
                setSelectedText(null)
                setTextToolbarOpen(false)
              }}
            />
          })()}
          {inlineText && (
            <InlineTextEditor
              key={`${inlineText.textId ?? 'new'}-${inlineText.clientX}-${inlineText.clientY}`}
              position={inlineText}
              initialHtml={inlineText.initialHtml}
              appearance={editorService.paragraphAppearance()}
              textId={inlineText.textId}
              onCommit={(content) => {
                try {
                  commitInlineText(inlineText, content)
                } catch (error) {
                  handleDocumentError(error)
                }
                setInlineText(null)
              }}
              onCancel={() => setInlineText(null)}
            />
          )}
          {isReady && (
            <BottomViewBar
              zoom={zoom}
              grid={documentState.grid}
              onZoom={refreshTool}
              onGrid={() => documentService.setGridEnabled(!documentState.grid)}
              onToolChange={refreshTool}
            />
          )}
          <ErrorMarkLayer results={liveCheckResults} />
          {updates && <SoftwareUpdateNotice updates={updates} readyTarget={leftToolPanel} onProblem={(text) => pushMessage(text, 'error')} />}
        </section>
        {templatesOpen && <TemplatePanel onClose={() => {
          setTemplatesOpen(false)
          requestAnimationFrame(() => document.querySelector<HTMLElement>('.left-tool-panel [data-testid="mold-template-lib"]')?.focus())
        }} onError={handleDocumentError} />}
        {experimentalTemplatesOpen && <ExperimentalTemplatePanel onClose={() => {
          setExperimentalTemplatesOpen(false)
          requestAnimationFrame(() => document.querySelector<HTMLElement>('.left-tool-panel [data-testid="mold-template-exp"]')?.focus())
        }} />}
        <RightElementPanel onChange={refreshTool} />
        {nmrWindows.map((window, index) => (
          <NmrWindow
            key={window.id}
            window={window}
            index={index}
            {...nmrActions}
          />
        ))}
      </div>
      <span className="sr-only" data-testid="document-state">{documentState.busy ? message('document.state.busy') : documentState.dirty ? message('document.state.dirty') : message('document.state.saved')}</span>
      <span className="sr-only" data-testid="editor-status">{isReady ? message('editor.ready') : message('editor.initializing')}</span>
      <ToastStack messages={messages} onDismiss={dismissMessage} />
      {dialog?.kind === 'settings' && <SettingsCenter initialPage={dialog.page} onClose={() => setDialog(null)} />}
      {importPlacement && <ImportPlacementPreview
        ket={importPlacement.ket}
        onCancel={() => setImportPlacement(null)}
        onPlace={(event) => {
          const placement = importPlacement
          setImportPlacement(null)
          if (!placement || placement.tabId !== documentService.getState().activeTabId) return
          try {
            editorService.insertImportedFragment(placement.ket, event.clientX, event.clientY)
          } catch (error) {
            handleDocumentError(error)
          }
        }}
      />}
      {dialog?.kind === 'import' && <ImportDialog getTabEpoch={() => tabEpoch} onImport={(ket) => setImportPlacement({ ket, tabId: activeTabId })} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'color' && <ColorDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'shortcuts' && <ShortcutsDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'check' && <StructureCheckDialog results={dialog.results} onClose={() => setDialog(null)} />}
      {stereoRequest && (
        <div className="modal-backdrop">
          <section className="simple-dialog" role="dialog" aria-modal="true" aria-label={message('stereo.title', '增强立体化学')}>
            <header><strong>{message('stereo.title', '增强立体化学')}</strong></header>
            <p>{message('stereo.help', '已选中手性中心。选择所属的增强立体化学组：')}</p>
            <footer>
              <button type="button" data-testid="stereo-and" className="primary" onClick={() => finishStereoGroup('&1')}>{message('stereo.and', '& 组')}</button>
              <button type="button" data-testid="stereo-or" className="primary" onClick={() => finishStereoGroup('or1')}>{message('stereo.or', 'or 组')}</button>
              <button type="button" onClick={() => finishStereoGroup(null)}>{message('stereo.cancel', '取消')}</button>
            </footer>
          </section>
        </div>
      )}
      {dialog?.kind === 'properties' && !nativePropertiesOpen && <MoleculePropertiesDialog state={dialog.state} onClose={closeProperties} />}
      {dialog?.kind === 'perspective' && <PerspectiveDialog activeTabId={activeTabId} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'search' && <SearchDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'feedback' && <FeedbackPopover onClose={closeFeedback} />}
      {dialog?.kind === 'officialNmr' && <OfficialNmrDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'templatePlugins' && templatePluginServices && <TemplatePluginDialog
        plugins={installedTemplatePlugins} pluginId={dialog.pluginId} service={templatePluginServices}
        onOpenNmr={() => setDialog({ kind: 'officialNmr' })} onChange={updateTemplatePlugins} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'bracketRotate' && <RotateBracketDialog bracketId={dialog.id} onClose={() => setDialog(null)} />}
      {atomLabelEdit && (
        <AtomLabelInput
          key={`${atomLabelEdit.tabId}-${atomLabelEdit.atomId}`}
          edit={atomLabelEdit}
          onCommit={(label, style, runs) => {
            const edit = atomLabelEdit
            setAtomLabelEdit(null)
            if (!edit) return
            // 提交前硬校验：会话绑定原标签，切走后只取消不提交
            if (edit.tabId !== documentService.getState().activeTabId) {
              pushMessage('文档已切换，已取消本次原子标签编辑。', 'warning')
              return
            }
            const next = label.trim() === edit.displayLabel ? edit.initialLabel : label.trim()
            if (!next) return
            const terminal = next !== edit.initialLabel ? terminalAtomSymbol(next) : undefined
            if (terminal && !editorService.isNeutralTerminalAtom(edit.atomId)) {
              pushMessage(message('label.terminalOnly'), 'warning')
              return
            }
            const symbol = terminal ?? next
            const nextStyle = { ...style }
            if (runs.length) nextStyle.runs = runs
            else delete nextStyle.runs
            editStructureLabel(edit.atomId, symbol, nextStyle)
            // 上游接受任意字符串并落盘；非元素/Generics 的标签会在导出与检索时被当作显示标签
            if (symbol !== edit.initialLabel && classifyAtomLabel(symbol) === 'custom') pushMessage(message('label.alias'), 'warning')
            refreshTool()
          }}
          onCancel={() => setAtomLabelEdit(null)}
        />
      )}
      {contextMenu && <ContextMenu hit={contextMenu.hit} x={contextMenu.x} y={contextMenu.y} onClose={() => setContextMenu(null)} onError={handleDocumentError} />}
      {tabContextMenu && (() => {
        const filePath = documentService.getDocumentFilePath(tabContextMenu.tabId)
        const close = (action: () => void) => { setTabContextMenu(null); action() }
        return (
          <div
            className="context-menu tab-context-menu"
            role="menu"
            data-testid="tab-context-menu"
            style={{ left: tabContextMenu.x, top: tabContextMenu.y }}
          >
            <div className="context-menu-group">
              <button type="button" className="context-menu-item" onClick={() => close(() => void documentService.closeDocument(tabContextMenu.tabId).catch(handleDocumentError))}>关闭</button>
              <button type="button" className="context-menu-item" onClick={() => close(() => void documentService.closeOtherTabs(tabContextMenu.tabId).catch(handleDocumentError))}>关闭其他</button>
              <button type="button" className="context-menu-item" onClick={() => close(() => void documentService.closeAllTabs().catch(handleDocumentError))}>关闭全部</button>
              <button
                type="button"
                className="context-menu-item"
                disabled={!filePath}
                title={filePath ?? '该标签尚未保存到文件'}
                onClick={() => close(() => { if (filePath) void getPlatform().clipboard.writeTextClipboard(filePath).catch(handleDocumentError) })}
              >
                复制文件路径
              </button>
            </div>
          </div>
        )
      })()}
      <UnsavedChangesDialog />
      <ConfirmDialog />
      <RecoveryDialog />
      <RetainedDraftsDialog />
      <AboutDialog />
    </main>
  )
}

export default App
