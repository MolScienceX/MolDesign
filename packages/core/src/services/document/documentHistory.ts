export type DocumentHistoryKind = 'structure' | 'presentation' | 'brackets' | 'plates' | 'equipment' | 'composite' | 'pluginData'

export interface DocumentHistoryEntry {
  id: number
  kind: DocumentHistoryKind
  description: string
  before?: unknown
  after?: unknown
}

export class DocumentHistory {
  private sequence = 0
  private baseId = 0
  private savedId: number | null = 0
  private undoEntries: DocumentHistoryEntry[] = []
  private redoEntries: DocumentHistoryEntry[] = []

  record(kind: DocumentHistoryKind, description: string, before?: unknown, after?: unknown): DocumentHistoryEntry {
    const entry = { id: ++this.sequence, kind, description, before, after }
    this.undoEntries.push(entry)
    if (this.undoEntries.length > 100) this.baseId = this.undoEntries.shift()!.id
    this.redoEntries = []
    return entry
  }

  takeUndo(): DocumentHistoryEntry | undefined {
    return this.undoEntries.pop()
  }

  takeRedo(): DocumentHistoryEntry | undefined {
    return this.redoEntries.pop()
  }

  peekUndo(): DocumentHistoryEntry | undefined {
    return this.undoEntries.at(-1)
  }

  peekRedo(): DocumentHistoryEntry | undefined {
    return this.redoEntries.at(-1)
  }

  /** 当前状态被视为历史起点：清空撤销栈，baseId 设为 boundaryId。 */
  dropUndoBelow(boundaryId: number): void {
    this.undoEntries = []
    this.baseId = boundaryId
    if (this.savedId !== null && this.savedId < this.baseId) this.savedId = null
  }

  clearRedo(): void {
    this.redoEntries = []
  }

  completeUndo(entry: DocumentHistoryEntry): void {
    this.redoEntries.push(entry)
  }

  completeRedo(entry: DocumentHistoryEntry): void {
    this.undoEntries.push(entry)
  }

  private get position(): number {
    return this.undoEntries.at(-1)?.id ?? this.baseId
  }

  markSaved(): void { this.savedId = this.position }

  invalidateSavePoint(): void { this.savedId = null }

  get atSavePoint(): boolean { return this.position === this.savedId }

  clear(): void {
    this.baseId = ++this.sequence
    this.savedId = this.baseId
    this.undoEntries = []
    this.redoEntries = []
  }

  get undoLength(): number {
    return this.undoEntries.length
  }

  get redoLength(): number {
    return this.redoEntries.length
  }
}
