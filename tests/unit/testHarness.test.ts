import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

describe('桌面测试运行目标', () => {
  it('所有 Electron 启动入口都支持打包版可执行文件', async () => {
    const directory = path.resolve('tests/e2e')
    const files = (await readdir(directory)).filter((file) => file.endsWith('.spec.ts'))
    const missing: string[] = []
    for (const file of files) {
      const source = await readFile(path.join(directory, file), 'utf8')
      if (source.includes('electron.launch') && !source.includes('process.env.MOLDESIGN_EXECUTABLE')) {
        missing.push(file)
      }
    }
    expect(missing).toEqual([])
  })
})
