import { saveResultImage } from '../../packages/core/src/services/nmr/nmrExport'
import { canvasSvgToPng } from '../../packages/core/src/services/export/exportService'
import { composeNmrSvg as compose, formatPeakTable } from '../../packages/MolSpect-NMR-offline/view/content'
import { release } from '../../packages/MolSpect-NMR-offline/compute'
import type { NmrPrediction } from '../../packages/MolSpect-NMR-offline/src'

export { formatPeakTable }
export function composeNmrSvg(prediction: NmrPrediction, structure?: string | null) {
  return compose(prediction, { packageId: release.id, packageVersion: release.version, engine: release.engine,
    engineVersion: release.engineVersion, engineSha256: 'fixture', library: { version: release.libraryVersion, sha256: 'fixture' } }, structure)
}
export function exportNmrSvg(prediction: NmrPrediction) {
  return saveResultImage(prediction.nucleus + '-NMR.svg', [{ name: 'SVG 矢量图', extensions: ['svg'] }], 'utf8',
    async () => composeNmrSvg(prediction))
}
export function exportNmrPng(prediction: NmrPrediction) {
  return saveResultImage(prediction.nucleus + '-NMR.png', [{ name: 'PNG 图片', extensions: ['png'] }], 'base64', async () => {
    const png = await canvasSvgToPng(composeNmrSvg(prediction), 2)
    return Buffer.from(await png.arrayBuffer()).toString('base64')
  })
}
