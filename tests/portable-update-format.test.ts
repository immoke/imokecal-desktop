import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  applyUpdateDelta, isNewerUpdateVersion, selectUpdatePackage, verifyPortableManifest, verifyUpdateBytes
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
