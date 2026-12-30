import type { PlatformServices } from './types'
import { pathDocuments } from './documents'

let platform: PlatformServices | null = null

export function initPlatform(implementation: PlatformServices): void {
  platform = implementation
}

export function getPlatform(): PlatformServices {
  if (!platform) throw new Error('平台能力尚未初始化。')
  return platform
}

export function hasCapability(name: keyof PlatformServices['capabilities']): boolean {
  const capabilities = getPlatform().capabilities
  if (name === 'imageCopy') return capabilities.imageCopy ?? capabilities.officeStaticCopy
  return capabilities[name] === true
}

export function resetPlatformForTests(): void {
  platform = null
}

export function getDocumentFiles() {
  const services = getPlatform()
  if (services.documents) return services.documents
  if (!services.dialogs || !services.files) throw new Error('平台缺少文档 I/O 适配器')
  return pathDocuments({ dialogs: services.dialogs, files: services.files })
}

export * from './types'
