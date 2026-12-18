import type { Page } from '@playwright/test'

export async function canvasAtomFill(page: Page, label: string): Promise<string | null> {
  return page.evaluate((target) => {
    const entry = [...window.ketcher!.editor.struct().atoms.entries()].find(([, atom]) => atom.label === target)
    if (!entry) return null
    const element = document.querySelector<SVGElement>(`.editor-tab-content.active [data-ketcher-editor] [data-atom-id="${entry[0]}"]`)
      ?? document.querySelector<SVGElement>(`[data-ketcher-editor]:not([hidden]) [data-atom-id="${entry[0]}"]`)
    return element?.style.fill || null
  }, label)
}

export async function svgAtomFill(page: Page, svgText: string, label: string): Promise<string | null> {
  return page.evaluate(({ svg, target }) => {
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
    const element = [...doc.querySelectorAll<SVGElement>('[data-atom-id]')].find((node) => node.textContent?.trim() === target)
    return element ? (element.style.fill || element.getAttribute('fill')) : null
  }, { svg: svgText, target: label })
}
