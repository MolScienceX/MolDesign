import { beforeEach } from 'vitest'
import { initPlatform } from '../../packages/core/src/platform'
import { createElectronPlatform } from '../../shells/electron/renderer/electronPlatform'

beforeEach(() => {
  initPlatform(createElectronPlatform())
})
