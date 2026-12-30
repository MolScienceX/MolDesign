const english: Record<string, string> = {
  'nmr.resultTitleSuffix': "prediction",
  'nmr.loading': "Calculating with the Molecular Spectroscopy - NMR (MolSpect-NMR) local engine…",
  'nmr.failedPrefix': "Prediction failed: ",
  'nmr.failedHint': "Retry recalculates the original molecule. To predict a different molecule, return to the document and start a new prediction.",
  'nmr.noStructureHint': "No structure was captured. Return to the document, select a molecule, and start a new prediction.",
  'nmr.close': "Close NMR prediction",
  'nmr.closeAction': "Close",
  'nmr.retry': "Retry",
  'nmr.copyPeaks': "Copy peak table",
  'nmr.copyPeaksTitle': "Copy peak table (tab-separated)",
  'nmr.export': "Export",
  'nmr.exportSvg': "Export as SVG vector image",
  'nmr.exportPng': "Export as PNG image",
  'nmr.copied': "Peak table copied to the clipboard.",
  'nmr.exported': "Exported {format} file.",
  'nmr.filterSvg': "SVG vector image",
  'nmr.filterPng': "PNG image",
  'nmr.tierHigh': "High confidence",
  'nmr.tierMid': "Medium confidence",
  'nmr.tierLow': "Low confidence",
  'nmr.labile': "Labile proton, for reference only",
  'nmr.noHit': "No match",
  'nmr.engine': "Engine: Molecular Spectroscopy - NMR (MolSpect-NMR) local {version}",
  'nmr.data': "Data: NMRShiftDB {month} · nmrshiftdb2 Database License",
  'nmr.licenseHelp': "Data license",
  'nmr.licensePanel': "Data source and full license",
  'nmr.licenseIntro': "Data comes from nmrshiftdb2 (www.nmrshiftdb.org); HOSE data derived from it is distributed under that license.",
  'nmr.licenseFile': "The full license ships with the installer: licenses/NMRShiftDB-DATA-LICENSE.txt",
  'nmr.table.index': "No.",
  'nmr.table.delta': "δ (ppm)",
  'nmr.table.confidence': "Confidence",
  'nmr.table.sphere': "Match level",
  'nmr.table.samples': "Samples",
  'nmr.table.notes': "Notes",
  'nmr.table.high': "High",
  'nmr.table.mid': "Medium",
  'nmr.table.low': "Low",
  'nmr.labileNote': "Labile proton, for reference only",
  'nmr.axisPpm': "ppm",
  'nmr.structureAria': "NMR predicted structure",
  'nmr.spectrumAria': "NMR predicted spectrum",
  'nmr.initFailed': "Unable to read result window parameters",
}
declare const __NMR_LICENSE__: string
export const dataLicense = typeof __NMR_LICENSE__ === 'string' ? __NMR_LICENSE__ : ''

export function message(key: string, fallback: string) {
  return typeof document !== 'undefined' && document.documentElement?.lang === 'en' ? english[key] ?? fallback : fallback
}

export function libraryMonth(version: string) {
  return version.replace(/^nmrshiftdb2-(\d{4})(\d{2})\d{2}.*$/, '$1-$2')
}
