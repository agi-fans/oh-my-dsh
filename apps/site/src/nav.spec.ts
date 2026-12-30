import { readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { docOrder } from './nav'

const contentRoot = fileURLToPath(new URL('../content', import.meta.url))

function collectDocs(locale: 'en' | 'zh'): string[] {
  const root = join(contentRoot, locale)
  const docs: string[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile() && entry.name.endsWith('.md')) {
        docs.push(relative(root, full).split(sep).join('/').replace(/\.md$/u, ''))
      }
    }
  }
  walk(root)
  return docs.sort()
}

describe('docs navigation', () => {
  it('lists every English and Chinese documentation page in navigation order', () => {
    const en = collectDocs('en')
    const zh = collectDocs('zh')
    expect(zh).toEqual(en)
    const navSlugs = docOrder.map(entry => entry.slug).sort()
    expect(new Set(navSlugs).size).toBe(navSlugs.length)
    expect(navSlugs).toEqual(en)
  })
})
