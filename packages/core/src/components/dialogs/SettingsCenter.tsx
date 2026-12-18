import { useCallback, useEffect, useRef, useState } from 'react'
import { getPlatform } from '../../platform'
import { message } from '../../../../../shared/i18n'
import { convertRenderOptions, KetSerializer, RenderStruct } from '../../ketcher'
import { markNominalFont } from '../../ketcher/nominalFont'
import { editorService } from '../../ketcher/editorService'
import { documentService } from '../../services/document/documentService'
import { ACS_1996_DOCUMENT_STYLE, DEFAULT_DOCUMENT_BOND_LENGTH, type DocumentStyle, type StylePreset } from '../../../../../shared/preferences'
import { FONT_CHOICES, fontWithFallback } from '../../../../../shared/fonts'

type SettingsPageInput = 'style' | 'general' | 'presets'
type PresetLoadState = 'loading' | 'ready' | 'failed'
type BondLengthUnit = NonNullable<DocumentStyle['bondLengthUnit']>
type StyleUnit = NonNullable<DocumentStyle['bondThicknessUnit']>

const COS30 = Math.sqrt(3) / 2

/**
 * 预览与画布共用同一份验证结构：单键、双键、链角、杂原子标签、楔键、虚楔键都在里面。
 * 只画这一份结构，改样式时用户能同时看到键长、多重键间距、楔宽与文字比例。
 */
const PREVIEW_KET = JSON.stringify({
  root: { nodes: [{ $ref: 'mol0' }] },
  mol0: {
    type: 'molecule',
    atoms: [
      { label: 'C', location: [0, 0, 0] },
      { label: 'C', location: [COS30, 0.5, 0] },
      { label: 'C', location: [2 * COS30, 0, 0] },
      { label: 'C', location: [3 * COS30, 0.5, 0] },
      { label: 'C', location: [4 * COS30, 0, 0] },
      { label: 'O', location: [5 * COS30, 0.5, 0] },
      { label: 'C', location: [6 * COS30, 0, 0] },
      { label: 'N', location: [3 * COS30, 1.5, 0] },
      { label: 'O', location: [4 * COS30, -1, 0] },
    ],
    bonds: [
      { type: 1, atoms: [0, 1] },
      { type: 2, atoms: [1, 2] },
      { type: 1, atoms: [2, 3] },
      { type: 1, atoms: [3, 4] },
      { type: 1, atoms: [4, 5] },
      { type: 1, atoms: [5, 6] },
      { type: 1, atoms: [3, 7], stereo: 1 },
      { type: 1, atoms: [4, 8], stereo: 6 },
    ],
  },
})

function validBondLength(value: string, unit: BondLengthUnit): boolean {
  const length = Number(value)
  return length >= 0.1 && length <= 1000 && convertRenderOptions({ bondLength: length, bondLengthUnit: unit }).microModeScale >= 1
}

function StylePreview({ style, ket }: { style: DocumentStyle; ket: string }) {
  const host = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    setFailed(false)
    try {
      if (!host.current) return
      const struct = new KetSerializer().deserialize(ket)
      if ([...struct.atoms.values()].some(atom => atom.charge || atom.radical) ||
          Object.values(documentService.getColorOverrides().atomLabels ?? {}).some(style => style.lonePair)) {
        const preview = host.current
        void editorService.captureChargedPreview(ket, style).then(svg => {
          if (!active) return
          const image = new Image()
          image.alt = message('settings.preview')
          image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
          preview.replaceChildren(image)
        }).catch(() => { if (active) setFailed(true) })
        return () => { active = false }
      }
      const merged = { ...editorService.getOptions(), ...style, autoScale: true, cachePrefix: 'settings-preview', needCache: false }
      const converted = convertRenderOptions(merged as unknown as Parameters<typeof convertRenderOptions>[0]) as unknown as Record<string, unknown>
      const options: Record<string, unknown> = {
        ...converted,
        // 画布走的 Render.updateOptions 会从带单位的值派生出下面几个渲染名；预览也显式给同一组。
        bondSpace: converted.bondSpacingInPx ?? converted.bondSpace,
        stereoBond: converted.stereoBondWidthInPx ?? converted.stereoBond,
        hashSpacing: converted.hashSpacingInPx ?? converted.hashSpacing,
        lineWidth: converted.bondThicknessInPx,
        lineattr: { ...(converted.lineattr as Record<string, unknown>), 'stroke-width': converted.bondThicknessInPx },
      }
      host.current.replaceChildren()
      markNominalFont(host.current, options)
      RenderStruct.render(host.current, struct, options as unknown as Parameters<typeof RenderStruct.render>[2])
    } catch {
      if (active) setFailed(true)
    }
    return () => { active = false }
  }, [style, ket])
  return (
    <aside className="settings-preview" data-testid="style-preview">
      <strong>{message('settings.preview')}</strong>
      <div ref={host} className="settings-preview-canvas" data-testid="style-preview-canvas" />
      {failed && <p className="dialog-error" role="alert">{message('settings.unavailable')}</p>}
      <p>{message('settings.hint')}</p>
    </aside>
  )
}

function UnitSelect({ label, value, onChange }: { label: string; value: StyleUnit; onChange: (unit: StyleUnit) => void }) {
  return <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value as StyleUnit)}><option value="px">px</option><option value="pt">pt</option><option value="cm">cm</option><option value="inch">inch</option></select>
}

export function SettingsCenter({ initialPage: _initialPage = 'style', onClose }: { initialPage?: SettingsPageInput; onClose: () => void }) {
  const store = getPlatform().store

  // 打开时定格目标图稿：期间切稿或关稿时，应用/预设不能写到别的图稿上。
  const [openedTabId] = useState(() => documentService.getState().activeTabId)
  const [targetError, setTargetError] = useState('')
  const [initialStyle] = useState<DocumentStyle>(() => editorService.getOptions())
  const [style, setStyle] = useState(initialStyle)
  const [previewKet, setPreviewKet] = useState(PREVIEW_KET)
  useEffect(() => {
    let active = true
    void editorService.getKet().then((ket) => {
      if (!active) return
      try {
        if (new KetSerializer().deserialize(ket).atoms.size > 0) setPreviewKet(ket)
      } catch {
        // 空稿或暂时读不到结构时保留标准样例。
      }
    }).catch(() => undefined)
    return () => { active = false }
  }, [])
  const [bondLengthDraft, setBondLengthDraft] = useState<{ value: string; unit: BondLengthUnit } | null>(null)
  const bondLengthValue = bondLengthDraft?.value ?? String(style.bondLength ?? DEFAULT_DOCUMENT_BOND_LENGTH.bondLength)
  const bondLengthUnit = bondLengthDraft?.unit ?? style.bondLengthUnit ?? DEFAULT_DOCUMENT_BOND_LENGTH.bondLengthUnit
  const invalidBondLength = bondLengthDraft !== null && !validBondLength(bondLengthValue, bondLengthUnit)
  const [userPresets, setUserPresets] = useState<StylePreset[]>([])
  const [selectedPreset, setSelectedPreset] = useState('default')
  const [presetName, setPresetName] = useState('')
  const [presetBusy, setPresetBusy] = useState(false)
  const [presetError, setPresetError] = useState('')
  const [pendingPresetWrite, setPendingPresetWrite] = useState<{ next: StylePreset[]; onSuccess?: () => void } | null>(null)
  const [presetLoad, setPresetLoad] = useState<PresetLoadState>('loading')
  const readSequence = useRef(0)
  const presetReady = presetLoad === 'ready'

  // 只有成功读回的列表才是可信列表。读取失败或尚未返回时，未知列表不能当成空列表写回。
  const loadPresets = useCallback(async () => {
    const sequence = ++readSequence.current
    setPresetLoad('loading')
    setPresetError('')
    try {
      const presets = await store.getStylePresets()
      if (sequence !== readSequence.current) return
      setUserPresets(presets)
      setPresetLoad('ready')
    } catch {
      if (sequence !== readSequence.current) return
      setPresetLoad('failed')
    }
  }, [store])

  useEffect(() => {
    void loadPresets()
    // 关闭/重开或重读时，作废尚未返回的旧读取结果。
    return () => { readSequence.current += 1 }
  }, [loadPresets])

  const defaultPresetName = message('settings.defaultPreset')
  const presets: StylePreset[] = [
    userPresets.find((preset) => preset.id === 'default') ?? { id: 'default', name: defaultPresetName, style: initialStyle, builtIn: true },
    { id: 'acs-1996', name: 'ACS 1996', style: { ...ACS_1996_DOCUMENT_STYLE }, builtIn: true },
    ...userPresets.filter((preset) => preset.id !== 'default'),
  ]

  const update = <K extends keyof DocumentStyle>(key: K, value: DocumentStyle[K]) => {
    const ranges: Partial<Record<keyof DocumentStyle, [number, number]>> = {
      bondThickness: [0.1, 10],
      bondSpacing: [1, 100],
      stereoBondWidth: [0.1, 50],
      hashSpacing: [0.1, 50],
      reactionComponentMarginSize: [0, 200],
      fontsz: [6, 96],
      fontszsub: [6, 96],
      chargeScale: [50, 200], radicalScale: [50, 200], lonePairScale: [50, 200],
      rotationStep: [1, 90],
    }
    const range = ranges[key]
    const nextValue = range && typeof value === 'number' ? Math.min(range[1], Math.max(range[0], value)) : value
    setStyle((current) => ({ ...current, [key]: nextValue }))
  }

  const editBondLength = (value: string, unit: BondLengthUnit) => {
    setBondLengthDraft({ value, unit })
    if (validBondLength(value, unit)) setStyle((current) => ({ ...current, bondLength: Number(value), bondLengthUnit: unit }))
  }

  const commitPresets = async (write: { next: StylePreset[]; onSuccess?: () => void }) => {
    if (!presetReady) return
    // 写操作开始后，任何尚未返回的旧读取结果都不得再覆盖列表。
    readSequence.current += 1
    setPresetBusy(true)
    try {
      await store.setStylePresets(write.next)
      setUserPresets(write.next)
      setPresetError('')
      setPendingPresetWrite(null)
      write.onSuccess?.()
    } catch {
      setPresetError(message('settings.presetSaveError'))
      setPendingPresetWrite(write)
    } finally {
      setPresetBusy(false)
    }
  }

  const loadPreset = () => {
    if (!presetReady) return
    const preset = presets.find((candidate) => candidate.id === selectedPreset)
    if (preset) {
      setBondLengthDraft(null)
      setStyle({ ...preset.style })
      setTargetError('')
    }
  }

  const addPreset = () => {
    const name = presetName.trim()
    if (!name || invalidBondLength) return
    const preset: StylePreset = { id: `user-${crypto.randomUUID()}`, name, style: { ...style } }
    void commitPresets({
      next: [...userPresets, preset],
      onSuccess: () => { setSelectedPreset(preset.id); setPresetName(''); setTargetError('') },
    })
  }

  const setDefaultPreset = () => {
    void commitPresets({
      next: [...userPresets.filter((preset) => preset.id !== 'default'), { id: 'default', name: defaultPresetName, style: { ...style } }],
      onSuccess: () => { setSelectedPreset('default'); setTargetError('') },
    })
  }

  const selectedUserPreset = userPresets.find((preset) => preset.id === selectedPreset)
  const canDelete = Boolean(selectedUserPreset) && selectedPreset !== 'default'

  const deletePreset = () => {
    if (!canDelete) return
    void commitPresets({
      next: userPresets.filter((preset) => preset.id !== selectedPreset),
      onSuccess: () => setSelectedPreset('default'),
    })
  }

  const apply = () => {
    if (documentService.getState().activeTabId !== openedTabId) {
      setTargetError(message('settings.styleTargetChanged'))
      return
    }
    if (style !== initialStyle) {
      editorService.applyOptions({ chargeScale: 100, radicalScale: 100, lonePairScale: 100, ...style })
      documentService.setDocumentStyle(style)
    }
    onClose()
  }

  return (
    <div className="modal-backdrop">
      <section className="settings-center" role="dialog" aria-modal="true" aria-label={message('settings.title')} data-testid="settings-center">
        <header>
          <strong>{message('settings.title')}</strong>
          <button type="button" data-testid="close-window-button" aria-label={message('shell.close')} onClick={onClose}>×</button>
        </header>

        <div className="settings-content style-settings">
          <div className="settings-form">
              <section className="settings-section" aria-labelledby="style-bonds-heading">
                <h3 id="style-bonds-heading">{message('settings.bondsSection')}</h3>
                <div className="settings-section-grid">
                  <label>{message('settings.bondLength')}<span className="setting-number-unit">
                    <input aria-label={message('settings.bondLength')} type="number" step="any" value={bondLengthValue} aria-invalid={invalidBondLength} aria-describedby={invalidBondLength ? 'bond-length-error' : undefined} onChange={(event) => editBondLength(event.target.value, bondLengthUnit)} />
                    <UnitSelect label={message('settings.lengthUnit')} value={bondLengthUnit} onChange={(unit) => editBondLength(bondLengthValue, unit)} />
                  </span></label>
                  <label>{message('settings.thickness')}<span className="setting-number-unit">
                    <input aria-label={message('settings.thickness')} type="number" step="0.1" value={style.bondThickness ?? 1} onChange={(event) => update('bondThickness', Number(event.target.value))} />
                    <UnitSelect label={message('settings.widthUnit')} value={style.bondThicknessUnit ?? 'px'} onChange={(unit) => update('bondThicknessUnit', unit)} />
                  </span></label>
                  <label>{message('settings.spacing')}<input aria-label={message('settings.spacing')} type="number" value={style.bondSpacing ?? 20} onChange={(event) => update('bondSpacing', Number(event.target.value))} /></label>
                  <label>{message('settings.aromatic')}<select value={style.aromaticCircle === false ? 'double' : 'circle'} onChange={(event) => update('aromaticCircle', event.target.value === 'circle')}><option value="circle">{message('settings.circle')}</option><option value="double">{message('settings.double')}</option></select></label>
                </div>
              </section>

              <section className="settings-section" aria-labelledby="style-arrows-heading">
                <h3 id="style-arrows-heading">{message('settings.arrowsSection')}</h3>
                <div className="settings-section-grid">
                  <label>{message('settings.margin')}<span className="setting-number-unit">
                    <input aria-label={message('settings.margin')} type="number" step="0.1" value={style.reactionComponentMarginSize ?? 20} onChange={(event) => update('reactionComponentMarginSize', Number(event.target.value))} />
                    <UnitSelect label={message('settings.marginUnit')} value={style.reactionComponentMarginSizeUnit ?? 'px'} onChange={(unit) => update('reactionComponentMarginSizeUnit', unit)} />
                  </span></label>
                </div>
              </section>

              <section className="settings-section" aria-labelledby="style-stereo-heading">
                <h3 id="style-stereo-heading">{message('settings.stereoSection')}</h3>
                <div className="settings-section-grid">
                  <label>{message('settings.stereoWidth')}<span className="setting-number-unit">
                    <input aria-label={message('settings.stereoWidth')} type="number" step="0.1" value={style.stereoBondWidth ?? 6} onChange={(event) => update('stereoBondWidth', Number(event.target.value))} />
                    <UnitSelect label={message('settings.stereoWidthUnit')} value={style.stereoBondWidthUnit ?? 'px'} onChange={(unit) => update('stereoBondWidthUnit', unit)} />
                  </span></label>
                  <label>{message('settings.hashSpacing')}<span className="setting-number-unit">
                    <input aria-label={message('settings.hashSpacing')} type="number" step="0.1" value={style.hashSpacing ?? 1.2} onChange={(event) => update('hashSpacing', Number(event.target.value))} />
                    <UnitSelect label={message('settings.hashSpacingUnit')} value={style.hashSpacingUnit ?? 'px'} onChange={(unit) => update('hashSpacingUnit', unit)} />
                  </span></label>
                  <label><input type="checkbox" checked={style.showStereoFlags !== false} onChange={(event) => update('showStereoFlags', event.target.checked)} />{message('settings.stereo')}</label>
                </div>
              </section>

              <section className="settings-section" aria-labelledby="style-text-heading">
                <h3 id="style-text-heading">{message('settings.textSection')}</h3>
                <div className="settings-section-grid">
                  <label>{message('settings.font')}<select value={style.font ?? '30px Arial'} onChange={(event) => update('font', event.target.value)}>{FONT_CHOICES.map((font) => <option key={font.value} value={`30px ${fontWithFallback(font.value)}`}>{font.label}</option>)}</select></label>
                  <label>{message('settings.fontSize')}<span className="setting-number-unit">
                    <input aria-label={message('settings.fontSize')} type="number" value={style.fontsz ?? 30} onChange={(event) => update('fontsz', Number(event.target.value))} />
                    <UnitSelect label={message('settings.fontUnit')} value={style.fontszUnit ?? 'px'} onChange={(unit) => update('fontszUnit', unit)} />
                  </span></label>
                  <label>{message('settings.subSize')}<span className="setting-number-unit">
                    <input aria-label={message('settings.subSize')} type="number" value={style.fontszsub ?? 20} onChange={(event) => update('fontszsub', Number(event.target.value))} />
                    <UnitSelect label={message('settings.subUnit')} value={style.fontszsubUnit ?? 'px'} onChange={(unit) => update('fontszsubUnit', unit)} />
                  </span></label>
                  <label><input type="checkbox" checked={style.carbonExplicitly === true} onChange={(event) => update('carbonExplicitly', event.target.checked)} />{message('settings.carbon')}</label>
                  {(['charge', 'radical', 'lonePair'] as const).map(kind => {
                    const key = `${kind}Scale` as const
                    const label = message(`settings.${kind}Size`)
                    return <label key={key} className="charge-size-setting">{label}<span className="setting-number-unit">
                      <input type="range" min="50" max="200" step="5" aria-label={label} value={style[key] ?? 100} onChange={event => update(key, Number(event.target.value))} />
                      <output>{style[key] ?? 100}%</output>
                    </span></label>
                  })}
                  <label><input type="checkbox" checked={style.showCharge !== false} onChange={(event) => update('showCharge', event.target.checked)} />{message('settings.charge')}</label>
                  <label><input type="checkbox" checked={style.showValence !== false} onChange={(event) => update('showValence', event.target.checked)} />{message('settings.valence')}</label>
                  <label><input type="checkbox" checked={style.showValenceWarnings !== false} onChange={(event) => update('showValenceWarnings', event.target.checked)} />{message('settings.warning')}</label>
                  <label><input type="checkbox" checked={style.atomColoring !== false} onChange={(event) => update('atomColoring', event.target.checked)} />{message('settings.cpk')}</label>
                </div>
              </section>

              <section className="settings-section" aria-labelledby="style-graphics-heading">
                <h3 id="style-graphics-heading">{message('settings.graphicsSection')}</h3>
                <div className="settings-section-grid">
                  <label>{message('settings.resolution')}<select aria-label={message('settings.resolution')} value={style.imageResolution ?? '72'} onChange={(event) => update('imageResolution', event.target.value as DocumentStyle['imageResolution'])}><option value="72">72 dpi</option><option value="600">600 dpi</option></select></label>
                  <label>{message('settings.angle')}<input aria-label={message('settings.angle')} type="number" value={style.rotationStep ?? 15} onChange={(event) => update('rotationStep', Number(event.target.value))} /></label>
                </div>
              </section>

              <section className="settings-section preset-section" aria-labelledby="style-presets-heading">
                <h3 id="style-presets-heading">{message('settings.presetsSection')}</h3>
                <div className="preset-manager">
                  <label>{message('settings.pickPreset')}<select aria-label={message('settings.pickPreset')} value={selectedPreset} disabled={presetBusy || !presetReady} onChange={(event) => setSelectedPreset(event.target.value)}>{presets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}</select></label>
                  <div className="preset-actions">
                    <button type="button" disabled={presetBusy || !presetReady} onClick={loadPreset}>{message('settings.load')}</button>
                    <button type="button" disabled={presetBusy || !presetReady || !canDelete} onClick={deletePreset}>{message('settings.deletePreset')}</button>
                    <button type="button" disabled={presetBusy || !presetReady || invalidBondLength} onClick={setDefaultPreset}>{message('settings.setDefault')}</button>
                  </div>
                  <label>{message('settings.newName')}<input aria-label={message('settings.newName')} placeholder={message('settings.newName')} value={presetName} disabled={presetBusy} onChange={(event) => setPresetName(event.target.value)} /></label>
                  <div className="preset-actions">
                    <button type="button" disabled={presetBusy || !presetReady || invalidBondLength || !presetName.trim()} onClick={addPreset}>{message('settings.save')}</button>
                  </div>
                  {presetLoad === 'loading' && <p className="settings-note" data-testid="preset-loading" role="status">{message('settings.presetLoading')}</p>}
                  {presetLoad === 'failed' && (
                    <div className="preset-error" role="alert" data-testid="preset-read-error">
                      <span>{message('settings.presetReadError')}</span>
                      <button type="button" data-testid="retry-preset-read" disabled={presetBusy} onClick={() => void loadPresets()}>{message('settings.presetRetry')}</button>
                    </div>
                  )}
                  {presetReady && presetError && (
                    <div className="preset-error" role="alert" data-testid="preset-error">
                      <span>{presetError}</span>
                      {pendingPresetWrite && <button type="button" disabled={presetBusy} onClick={() => void commitPresets(pendingPresetWrite)}>{message('settings.presetRetry')}</button>}
                      <button type="button" disabled={presetBusy} onClick={() => { setPresetError(''); setPendingPresetWrite(null) }}>{message('settings.cancel')}</button>
                    </div>
                  )}
                </div>
              </section>

              {invalidBondLength ? <p id="bond-length-error" className="settings-note" role="status">{message('settings.invalidBondLength')}</p> : <p className="settings-note">{message('settings.persist')}</p>}
              {targetError && <p className="settings-note dialog-error" role="alert" data-testid="style-target-error">{targetError}</p>}
            </div>
            <StylePreview style={style} ket={previewKet} />
          </div>

        <footer>
          <button type="button" onClick={onClose}>{message('settings.cancel')}</button>
          <button type="button" className="primary" data-testid="apply-settings" disabled={invalidBondLength} onClick={apply}>{message('settings.apply')}</button>
        </footer>
      </section>
    </div>
  )
}
