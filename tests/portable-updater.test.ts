import { describe, expect, it } from 'vitest'
import { newerPortableRelease } from '../src/main/updater'

function release(version: string) {
  return {
    draft: false,
    prerelease: false,
    tag_name: 'v' + version,
    assets: [{ name: 'iMoke-Calendar-' + version + '-windows-x64-portable.zip', state: 'uploaded' }]
  }
}

describe('portable releases', () => {
  it('compares public version components numerically', () => {
    expect(newerPortableRelease(release('1.2.0.10'), '1.2.0.9')).toBe('1.2.0.10')
    expect(newerPortableRelease(release('1.2.0.9'), '1.2.0.10')).toBeUndefined()
    expect(newerPortableRelease(release('1.2.0.9'), '1.2.0.9')).toBeUndefined()
  })

  it('recognizes portable assets from releases made before the rename', () => {
    const previous = release('1.2.0.6')
    previous.assets[0].name = 'iMoke-Calendar-1.2.0.6-windows-x64-portable.zip'
    expect(newerPortableRelease(previous, '1.2.0.5')).toBe('1.2.0.6')
  })

  it('requires a published stable release with the actual portable ZIP', () => {
    const newer = release('1.2.0.10')
    expect(newerPortableRelease({ ...newer, draft: true }, '1.2.0.9')).toBeUndefined()
    expect(newerPortableRelease({ ...newer, prerelease: true }, '1.2.0.9')).toBeUndefined()
    expect(newerPortableRelease({ ...newer, assets: [] }, '1.2.0.9')).toBeUndefined()
    expect(newerPortableRelease({ ...newer, tag_name: 'v1.2.0.10-beta' }, '1.2.0.9')).toBeUndefined()
  })
})
