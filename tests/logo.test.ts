import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// resources/icon.svg is the logo; `npm run icons` makes the other copies from it. A new design
// once reached the SVG and the PNG and stopped there, so the website, the README and every
// Windows icon kept showing the old one.
const projectFile = (path: string) => resolve(import.meta.dirname, '..', path)
const source = readFileSync(projectFile('resources/icon.svg'), 'utf8')
const withoutRootTag = (svg: string) => svg.replace(/^<svg [^>]*>/, '').trim()

function icoEntries(ico: Buffer): { size: number; isBitmap: boolean; inkPixels: number }[] {
  return Array.from({ length: ico.readUInt16LE(4) }, (_, i) => {
    const entry = 6 + i * 16
    const size = ico[entry] || 256
    const offset = ico.readUInt32LE(entry + 12)
    let inkPixels = 0
    for (let pixel = offset + 40; pixel < offset + 40 + size * size * 4; pixel += 4) {
      if (ico[pixel + 3] > 0 && ico[pixel + 2] < 20 && ico[pixel + 1] > 205 && ico[pixel] > 230) inkPixels++
    }
    return { size, isBitmap: ico.readUInt32LE(offset) === 40, inkPixels }
  })
}

describe('the logo', () => {
  it.each(['site/mark.svg', 'docs/assets/mark.svg', 'src/renderer/src/assets/mark.svg'])(
    '%s draws what icon.svg draws',
    (path) => {
      const mark = readFileSync(projectFile(path), 'utf8')

      expect(withoutRootTag(mark)).toBe(withoutRootTag(source))
      expect(mark).toContain('aria-label="imokecal-desktop"')
    }
  )

  it('has every Windows size and draws the cyan mark', () => {
    const entries = icoEntries(readFileSync(projectFile('resources/icon.ico')))

    expect(source).toContain('fill="#00e4ff"')
    expect(entries.map((entry) => entry.size).sort((a, b) => a - b)).toEqual([16, 32, 48, 64, 128, 256])
    for (const entry of entries) {
      expect(entry.isBitmap).toBe(true)
      expect(entry.inkPixels).toBeGreaterThan(entry.size * entry.size / 12)
    }
  })
})
