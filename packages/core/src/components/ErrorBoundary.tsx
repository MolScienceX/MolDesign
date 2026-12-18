import { Component, type ErrorInfo, type ReactNode } from 'react'
import { getPlatform } from '../platform'
import { saveCrashRecovery } from '../services/document/crashRecovery'

type BoundaryState = { error: Error | null; saving: boolean; draftError: string }
export class ErrorBoundary extends Component<{ children: ReactNode; onError?: (message: string) => void }, BoundaryState> {
  state: BoundaryState = { error: null, saving: false, draftError: '' }

  static getDerivedStateFromError(error: Error) {
    return { error, saving: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('MolDesign 渲染错误', error, info.componentStack)
    void saveCrashRecovery().then(() => this.setState({ saving: false })).catch((cause: unknown) =>
      this.setState({ saving: false, draftError: `草稿未保存：${cause instanceof Error ? cause.message : String(cause)}` }))
    this.props.onError?.(error.message)
    if (localStorage.getItem('moldesign:diagnostics') === '1') void getPlatform().window.writeDiagnostic(`${error.stack ?? error.message}\n${info.componentStack ?? ''}`).catch(() => undefined)
  }

  render() {
    if (this.state.error) return (
      <section className="editor-error-boundary" role="alert">
        <h1>MolDesign 遇到问题</h1>
        <p>{this.state.error.message}</p>
        {this.state.draftError && <p>{this.state.draftError}</p>}
        <button type="button" disabled={this.state.saving} onClick={() => window.location.reload()}>
          {this.state.saving ? '正在保存恢复草稿…' : this.state.draftError ? '重新载入' : '重新载入并恢复文档'}
        </button>
      </section>
    )
    return this.props.children
  }
}
