import { useEffect, useRef, useState } from 'react'
import { sessionLocale } from '../../../../../shared/i18n'
import { packageReason } from '../../../../../shared/packageReason'
import type { Command, Status } from '../../../../../shared/officialState'
import { officialPackage } from '../../services/nmr/nmrOperation'
import { refreshPackage } from '../../services/nmr/packageStatus'

export function OfficialNmrDialog({ onClose }: { onClose(): void }) {
  const en = sessionLocale() === 'en'
  const t = (zh: string, english: string) => en ? english : zh
  const [status, setStatus] = useState<Status>()
  const [preview, setPreview] = useState<Status['preview']>()
  useEffect(() => () => {
    if (preview) void officialPackage({ action: 'cancel' }).catch(() => {})
  }, [preview])
  const [confirm, setConfirm] = useState<'remove' | 'revoke'>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  const revision = useRef(0)

  useEffect(() => { close.current?.focus() }, [])
  useEffect(() => {
    if (busy) return
    let active = true
    const generation = ++revision.current
    const poll = async () => {
      try {
        const value = await officialPackage({ action: 'status' })
        if (active && generation === revision.current) setStatus(value)
      } catch {
        if (active && generation === revision.current) setStatus(undefined)
      }
    }
    void poll()
    const timer = setInterval(() => void poll(), 1000)
    return () => { active = false; clearInterval(timer) }
  }, [busy])

  const run = async (request: Command | File) => {
    if (busy) return
    revision.current++
    setBusy(true)
    setConfirm(undefined)
    setError('')
    try {
      let command: Command
      if (request instanceof File) {
        if (request.size > 64 * 1024 * 1024) throw new Error()
        command = { action: 'install', bytes: new Uint8Array(await request.arrayBuffer()) }
      } else command = request
      const next = await officialPackage(command)
      setStatus(next)
      setPreview(next.preview)
      await refreshPackage()
    } catch (cause) {
      setPreview(undefined)
      if (!(request instanceof File) && ['choose', 'confirm'].includes(request.action)) {
        const detail = String(cause)
        const range = detail.match(/compatibility ([0-9.]+) ([0-9.]+)/)
        setError(range ? t('此插件需要的 MolDesign 版本范围为 ', 'This plugin requires MolDesign ') + '≥ ' + range[1] + ', < ' + range[2]
          : /rollback|conflict/.test(detail) ? t('发布序号过旧或版本冲突。请选择更新的官方包。', 'Older release or conflicting version. Select a newer official package.')
          : /compatibility/.test(detail) ? t('插件、权限或软件版本不兼容。请核对最低软件版本。', 'Incompatible package or permissions. Check the required app version.')
          : /expired/.test(detail) ? t('确认已过期，请重新选择。', 'Confirmation expired. Select the file again.')
          : /revoked/.test(detail) ? t('此包已撤权。请选择新的官方包。', 'Package revoked. Select a new official package.')
          : /busy/.test(detail) ? t('请先完成其他窗口的操作。', 'Finish the operation in the other window first.')
          : t('校验或写入失败。请检查官方文件、签名和存储空间。', 'Verification or write failed. Check the official file, signature and free space.'))
        return
      }
      setError(request instanceof File
        ? t('安装失败。请使用与当前软件配套的完整 ZIP 包，并检查存储空间。', 'Installation failed. Check the ZIP for this release and available storage.')
        : t('操作失败，请检查插件状态和存储权限。', 'Operation failed. Check package status and storage permissions.'))
    } finally { setBusy(false) }
  }

  const mode = status?.mode ?? 'unavailable'
  const counts = status?.counts
  const inUse = !!counts && counts.calculation + counts.window + counts.export > 0
  const active = mode === 'enabled' || mode === 'disabled'
  const revoke = confirm === 'revoke'
  const name = 'MolSpect-NMR-offline'
  return <div className="modal-backdrop">
    <section role="dialog" aria-modal="true" aria-label={name} className="settings-center template-plugin-dialog" onKeyDown={e => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      if (preview) void run({ action: 'cancel' })
      else if (confirm) setConfirm(undefined)
      else if (!busy) onClose()
    }}>
      <header><strong>{name}</strong>
        <button type="button" ref={close} disabled={busy} aria-label={t('关闭', 'Close')} onClick={onClose}>×</button>
      </header>
      <div className="template-plugin-list official-nmr-options">
        <strong role="status">{packageReason(mode, en) ?? t('已启用', 'Enabled')}</strong>
        {status?.desktop && status.version && <p>{t('当前版本', 'Current version')} <b data-testid="official-version">{status.version}</b></p>}
        {status?.problem === 'policy'
          ? <p role="alert">{t('无法验证原有信任通知。请导入由新备用钥匙签署的最新通知（.mdkeys）。', 'Cannot verify the previous trust notice. Import a newer .mdkeys notice signed by the new backup key.')}</p>
          : status?.problem === 'compatibility' ? <p role="alert">{t('当前软件与插件不兼容，请更新软件或选择兼容的插件新版。', 'Incompatible plugin. Update the app or select a compatible newer plugin.')}</p> : status?.problem && <p role="alert">{t('未能切换版本，请检查文件与磁盘空间后重试。', 'Switch failed. Check the file and free space before retrying.')}</p>}
        <dl>
          <div><dt>{t('计算任务', 'Calculations')}</dt><dd>{counts?.calculation ?? '—'}</dd></div>
          <div><dt>{t('结果窗口', 'Result windows')}</dt><dd data-testid="official-windows">{counts?.window ?? '—'}</dd></div>
          <div><dt>{t('导出任务', 'Exports')}</dt><dd>{counts?.export ?? '—'}</dd></div>
        </dl>
        {preview ? <>
          <p>MolDesign · {preview.policy ? t('更新离线信任记录', 'Update offline trust policy') : preview.version} · #{preview.sequence}</p>
          {!preview.policy && <p>MolDesign ≥ {preview.minHost}, &lt; {preview.maxHost} · SDK 1 · {t('仅读取选中分子，无新增权限', 'Read selected molecule only. No new permissions.')}</p>}
          {preview.policy ? <p>{t('更换信任公钥或撤权可能立即关闭结果窗。', 'Key rotation or revocation may close results immediately.')}</p>
            : inUse && <p>{t('确认后暂停新任务，所有任务和窗口结束后切换。', 'New requests will pause until all tasks and windows close.')}</p>}
          <div>
            <button type="button" disabled={busy} onClick={() => void run({ action: 'cancel' })}>{t('取消', 'Cancel')}</button>
            <button type="button" data-testid="official-confirm" disabled={busy} onClick={() => void run({ action: 'confirm', token: preview.token })}>{t('确认', 'Confirm')}</button>
          </div>
        </> : status?.desktop && !confirm && <button type="button" data-testid="official-choose"
          disabled={busy || mode === 'removing' || mode === 'waiting'} onClick={() => void run({ action: 'choose' })}>
          {status.problem === 'policy' ? t('导入恢复通知', 'Import recovery notice') : mode === 'removed' ? t('从本地安装', 'Install from file') : t('从本地升级或修复', 'Upgrade or repair from file')} {status.problem === 'policy' ? '(.mdkeys)' : '(.mdpkg / .mdkeys)'}</button>}
        {preview || status?.problem === 'policy' ? null : mode === 'revoked' && status?.desktop ? <p>{t('请导入尚未撤权的官方新版。', 'Import a newer authorized release.')}</p>
          : mode === 'revoked' ? <p>{t('这一版已撤权，须等待软件提供通过校验的新版。', 'Revoked for this release. A different verified package must ship with the application.')}</p>
          : confirm ? <>
            <p role="alert">{revoke
              ? t('立即停止预测并关闭所有结果。重新安装同一个包也无法恢复，须使用不同的已校验版本。', 'Stop predictions and close all results now. Reinstalling the same package cannot restore access.')
              : t('立即停止接收新任务。已有窗口可继续查看，最后一项占用释放后删除插件。', 'Stop new requests. The package will be removed when all tasks and windows close.')}</p>
            <div>
              <button type="button" onClick={() => setConfirm(undefined)}>{t('取消', 'Cancel')}</button>
              <button type="button" className="danger" onClick={() => void run({ action: confirm })}>{revoke ? t('确认撤权', 'Confirm revocation') : t('确认卸载', 'Confirm removal')}</button>
            </div>
          </> : <>
            {status?.desktop && mode === 'waiting'
              ? <p>{t('请关闭结果窗口并等待升级完成。若在等待期间退出软件，下次需要重新选择插件包。', 'Close result windows and wait for the upgrade. If you quit while waiting, select the package again next time.')}</p>
              : inUse && <p>{t('关闭结果窗口并等待任务结束后可重新安装。', 'Close all results and wait for tasks to finish before reinstalling.')}</p>}
            <div>
              {active && <button type="button" disabled={busy} onClick={() => void run({ action: mode === 'enabled' ? 'disable' : 'enable' })}>
                {mode === 'enabled' ? t('停用', 'Disable') : t('启用', 'Enable')}</button>}
              {!status?.signedOnly && <><input type="file" hidden accept=".zip" ref={picker} onChange={e => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) void run(file)
              }}/>
              <button type="button" disabled={busy || inUse || mode === 'removing' || mode === 'waiting'} onClick={() => picker.current?.click()}>
                {t('从本地 ZIP 重装', 'Reinstall from ZIP')}</button></>}
              {(active || mode === 'damaged' || (status?.desktop && mode === 'waiting')) && <>
                <button type="button" disabled={busy} onClick={() => setConfirm('remove')}>{t('卸载', 'Uninstall')}</button>
                <button type="button" disabled={busy} className="danger" onClick={() => setConfirm('revoke')}>{t('紧急撤权', 'Revoke access')}</button>
              </>}
            </div>
          </>}
        {error && <p role="alert">{error}</p>}
      </div>
    </section>
  </div>
}
