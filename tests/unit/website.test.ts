import { readdirSync, readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = 'website'
const files = new Set(readdirSync(root, { recursive: true, encoding: 'utf8' })
  .map(name => name.replaceAll('\\', '/')))
const text = (name: string) => readFileSync(join(root, name), 'utf8')
const pages = new Map([...files].filter(name => name.endsWith('.html')).map(name => [name, text(name)]))

describe('MolDesign website', () => {
  it('ships both editions of the site and downloadable PDF guides', () => {
    for (const [prefix, guide, pdf] of [
      ['', 'guide/index.html', 'MolDesign-使用手册.pdf'],
      ['en/', 'guide/en/index.html', 'MolDesign-User-Guide.pdf'],
    ]) {
      for (const page of ['index.html', 'features.html', 'faq.html']) {
        expect(pages.has(prefix + page), prefix + page).toBe(true)
      }
      const manual = 'guide/pdf/' + pdf
      expect(pages.get(guide)).toContain(posix.relative(posix.dirname(guide), manual))
      expect(readFileSync(join(root, manual)).subarray(0, 5).toString()).toBe('%PDF-')
      expect(text('README.md')).toContain(manual)
    }
    expect(text('README.md')).toContain('FAQ.md')
    expect([...files].filter(name => /\.zip$/i.test(name))).toEqual([])
  })

  it('resolves local links, lesson anchors, videos and exercises with exact case', () => {
    const broken: string[] = []
    function check(page: string, href: string) {
      if (/^(?:[a-z]+:|\/\/)/i.test(href)) return
      const [path, anchor] = href.split('#')
      const target = path ? posix.join(posix.dirname(page), decodeURIComponent(path.split('?')[0])) : page
      if (!files.has(target) || (anchor && pages.has(target) && !pages.get(target)?.includes('id="' + anchor + '"'))) {
        broken.push(page + ' → ' + href)
      }
    }
    for (const [name, html] of pages) {
      for (const [, href] of html.matchAll(/\s(?:href|src|data-src|poster)="([^"]+)"/g)) check(name, href)
    }
    for (const name of ['README.md', 'FAQ.md']) {
      for (const [, href] of text(name).matchAll(/\]\(([^)]+)\)/g)) check(name, href)
    }
    expect(broken).toEqual([])
  })
})
