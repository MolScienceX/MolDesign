import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import packageJson from '../../package.json'
import {
  APPLICATION_ID,
  APP_RENDERER_URL,
  ENGLISH_PRODUCT_NAME,
  NATIVE_DOCUMENT_EXTENSION,
  PRODUCT_FULL_NAME,
  PRODUCT_NAME,
} from '../../shared/branding'

describe('brand and packaging metadata', () => {
  it('保持共享品牌、npm 元数据和安装配置一致', async () => {
    const builder = await readFile('shells/electron/electron-builder.yml', 'utf8')
    expect(PRODUCT_NAME).toBe('分子设计')
    expect(ENGLISH_PRODUCT_NAME).toBe('MolDesign')
    expect(PRODUCT_FULL_NAME).toBe('分子设计（MolDesign）')
    expect(PRODUCT_NAME).toBe(packageJson.productName)
    expect(builder).toContain(`appId: ${APPLICATION_ID}`)
    expect(builder).toContain(`productName: ${PRODUCT_NAME}`)
    expect(builder).toContain('executableName: MolDesign')
    expect(builder).toContain('artifactName: MolDesign-${buildVersion}-${arch}.${ext}')
    expect(builder).toContain(`shortcutName: ${PRODUCT_NAME}`)
    expect(builder).toContain(`ext: ${NATIVE_DOCUMENT_EXTENSION}`)
    expect(APP_RENDERER_URL).toBe('app://moldesign/index.html')
  })

  it('uses the supplied SVG as the single logo source', async () => {
    const logo = await readFile('resources/logo.svg', 'utf8')
    expect(logo).toContain('width="726" height="727"')
    expect(logo.match(/<path /g)).toHaveLength(4)
  })
})
