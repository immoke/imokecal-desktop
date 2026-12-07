import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import {
  applyUpdateDelta, isNewerUpdateVersion, selectUpdatePackage, unpackPortableUpdateZip, verifyPortableManifest, verifyUpdateBytes
} from '../src/main/portable-update-format'

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const key = publicKey.export({ format: 'jwk' })
const runtime = 'a'.repeat(64)
const base = 'b'.repeat(64)
const result = 'c'.repeat(64)
const delta = { file: '1.2.0.10/delta.gz', bytes: 19, sha256: result, format: 'git-delta-gzip', fromSha256: base }
const complete = { file: '1.2.0.10/app.asar.gz', bytes: 123, sha256: result, format: 'asar-gzip' }
const manifest = {
  schema: 1, product: 'imokecal-desktop', version: '1.2.0.10', runtimeSha256: [runtime],
  target: { bytes: 1024, sha256: result }, packages: [complete, delta]
}

function signed(value: unknown) {
  const payload = Buffer.from(JSON.stringify(value))
  return { payload: payload.toString('base64'), signature: sign('sha256', payload, privateKey).toString('base64') }
}

describe('portable update manifest', () => {
  it('accepts only the signed metadata and chooses the smallest compatible download', () => {
    const checked = verifyPortableManifest(JSON.stringify(signed(manifest)), key)
    expect(selectUpdatePackage(checked, runtime, base)).toEqual(delta)
    expect(selectUpdatePackage(checked, runtime, 'd'.repeat(64))).toEqual(complete)
    expect(selectUpdatePackage(checked, 'd'.repeat(64), base)).toBeUndefined()
    expect(selectUpdatePackage(checked, runtime, result)).toBeUndefined()
    expect(isNewerUpdateVersion('1.2.0.10', '1.2.0.9')).toBe(true)
    expect(isNewerUpdateVersion('1.2.0.9', '1.2.0.10')).toBe(false)
  })

  it('rejects tampered metadata, unsafe paths, and oversized archives', () => {
    const envelope = signed(manifest)
    const changed = signed({ ...manifest, version: '1.2.0.11' })
    expect(() => verifyPortableManifest(JSON.stringify({ ...envelope, payload: changed.payload }), key)).toThrow('Invalid update signature')
    for (const file of ['https://elsewhere.test/a.gz', '1.2.0.10/../outside.gz', '1.2.0.10/a%2foutside.gz']) {
      expect(() => verifyPortableManifest(JSON.stringify(signed({
        ...manifest, packages: [{ ...complete, file }]
      })), key)).toThrow('Invalid update package')
    }
    expect(() => verifyPortableManifest(JSON.stringify(signed({
      ...manifest, target: { ...manifest.target, bytes: 2 ** 30 }
    })), key)).toThrow('Invalid update manifest')
  })
})

describe('portable update archive', () => {
  it('selects and verifies the same ZIP that can be extracted over the program folder', () => {
    const archive = Buffer.from('new application archive')
    const digest = (data: Buffer) => ({ bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') })
    const zip = Buffer.from(zipSync({ 'resources/app.asar': archive }))
    const entry = { file: '1.2.0.10/imokecal-desktop-1.2.0.10-windows-x64-update.zip', format: 'asar-zip', ...digest(zip) }
    const target = digest(archive)
    const checked = verifyPortableManifest(JSON.stringify(signed({ ...manifest, target, packages: [entry] })), key)
    expect(selectUpdatePackage(checked, runtime, base)).toEqual(entry)
    expect(selectUpdatePackage(checked, runtime, 'd'.repeat(64))).toEqual(entry)
    expect(selectUpdatePackage(checked, 'd'.repeat(64), base)).toBeUndefined()
    expect(selectUpdatePackage(checked, runtime, target.sha256)).toBeUndefined()
    verifyUpdateBytes(zip, entry)
    expect(unpackPortableUpdateZip(zip, target)).toEqual(archive)
    expect(() => unpackPortableUpdateZip(zip, { ...target, sha256: result })).toThrow('Update file verification failed')
    expect(() => verifyPortableManifest(JSON.stringify(signed({
      ...manifest, packages: [{ ...entry, file: '1.2.0.10/archive.gz' }]
    })), key)).toThrow('Invalid update package')
  })

  it('rejects ZIP entries outside the one application archive or with invalid sizes', () => {
    const file = Buffer.from('not a real application')
    const expected = { bytes: file.length, sha256: createHash('sha256').update(file).digest('hex') }
    const invalid: Array<Record<string, Uint8Array>> = [
      { '../resources/app.asar': file },
      { 'resources/app.asar': file, 'imokecal.sqlite': file },
      { 'resources/app.asar': Buffer.alloc(2 * file.length) }
    ]
    for (const entries of invalid) {
      expect(() => unpackPortableUpdateZip(Buffer.from(zipSync(entries)), expected)).toThrow('Invalid portable update ZIP entry')
    }
  })

  it('rebuilds files with literal and copied bytes and detects corrupted results', () => {
    const source = Buffer.from('abcdef')
    const patch = Buffer.from([6, 6, 0x90, 2, 2, 88, 89, 0x91, 4, 2])
    const rebuilt = applyUpdateDelta(source, patch, 6)
    expect(rebuilt.toString()).toBe('abXYef')
    verifyUpdateBytes(rebuilt, { bytes: 6, sha256: createHash('sha256').update('abXYef').digest('hex') })
    expect(() => verifyUpdateBytes(rebuilt, { bytes: 6, sha256: result })).toThrow('Update file verification failed')
    expect(() => applyUpdateDelta(source, patch.subarray(0, -1), 6)).toThrow('Truncated update delta')
    expect(() => applyUpdateDelta(source, Buffer.from([6, 6, 0x91, 4, 6]), 6)).toThrow('Invalid update delta copy')
  })
})
