import path from 'node:path'
import { defineConfig } from '@playwright/test'
import baseConfig from './playwright.config'

// baseConfig（playwright.config.ts）已删除继承来的 ELECTRON_RUN_AS_NODE；这里不再重复。
process.env.MOLDESIGN_ENABLE_DIAGNOSTICS = '1'
process.env.MOLDESIGN_EXECUTABLE = process.env.MOLDESIGN_EXECUTABLE
  ? path.resolve(process.env.MOLDESIGN_EXECUTABLE)
  : path.resolve(__dirname, 'release/win-unpacked/MolDesign.exe')

export default defineConfig({
  ...baseConfig,
})
