import path from 'node:path'
import { app } from 'electron'
import { runOfficeProcess, type OfficeCopyPayload } from '../officeService'

export async function copyOleObject(payload: OfficeCopyPayload): Promise<void> {
  if (!payload.Ket || !payload.Svg) {
    throw new Error('OLE 复制缺少 KET 或 SVG')
  }
  const executablePath = app.isPackaged
    ? path.join(process.resourcesPath, 'ole', 'x64', 'MolDesign.Ole.exe')
    : path.join(app.getAppPath(), 'resources', 'ole', 'x64', 'MolDesign.Ole.exe')
  await runOfficeProcess(executablePath, ['/Copy'], payload)
}
