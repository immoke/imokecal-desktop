import { createHash, createPublicKey, verify, type JsonWebKey } from 'node:crypto'
import { unzipSync } from 'fflate'
import { PRODUCT_NAME } from '@shared/app-identity'

export const UPDATE_MAX_MANIFEST_BYTES = 128 * 1024
export const UPDATE_MAX_PACKAGE_BYTES = 128 * 1024 * 1024
export const UPDATE_MAX_ARCHIVE_BYTES = 256 * 1024 * 1024

interface Digest {
  bytes: number
  sha256: string
}

export type PortableUpdatePackage = Digest & (
  { file: string; format: 'asar-gzip' | 'asar-zip' } |
  { file: string; format: 'git-delta-gzip'; fromSha256: string }
)

export interface PortableUpdateManifest {
  schema: 1
  product: typeof PRODUCT_NAME
  version: string
  runtimeSha256: string[]
  target: Digest
  packages: PortableUpdatePackage[]
}

const SHA256 = /^[a-f0-9]{64}$/
const VERSION = /^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){3}$/

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

export function isNewerUpdateVersion(version: string, current: string): boolean {
  if (!VERSION.test(version) || !VERSION.test(current)) return false
  const previous = current.split('.').map(Number)
  const difference = version.split('.').map((part, index) => Number(part) - previous[index]).find(Boolean)
  return difference !== undefined && difference > 0
}

function sha256String(value: unknown): value is string {
  return typeof value === 'string' && SHA256.test(value)
}

function digest(value: unknown, maxBytes: number): value is Digest {
  const record = object(value)
  return record !== undefined && typeof record.bytes === 'number' && Number.isSafeInteger(record.bytes) &&
    record.bytes > 0 && record.bytes <= maxBytes && sha256String(record.sha256)
}

function parseManifest(value: unknown): PortableUpdateManifest {
  const manifest = object(value)
  if (!manifest || manifest.schema !== 1 || manifest.product !== PRODUCT_NAME ||
    typeof manifest.version !== 'string' || !VERSION.test(manifest.version) ||
    !Array.isArray(manifest.runtimeSha256) || manifest.runtimeSha256.length < 1 || manifest.runtimeSha256.length > 32 ||
    !manifest.runtimeSha256.every(sha256String) || !digest(manifest.target, UPDATE_MAX_ARCHIVE_BYTES) ||
    !Array.isArray(manifest.packages) || manifest.packages.length < 1 || manifest.packages.length > 65) {
    throw new Error('Invalid update manifest')
  }
  const prefix = manifest.version + '/'
  for (const entry of manifest.packages) {
    const pkg = object(entry)
    if (!pkg || !digest(pkg, UPDATE_MAX_PACKAGE_BYTES) || typeof pkg.file !== 'string' ||
      !pkg.file.startsWith(prefix) || !/^[a-z0-9][a-z0-9._-]{0,128}\.(?:gz|zip)$/.test(pkg.file.slice(prefix.length))) {
      throw new Error('Invalid update package')
    }
    const validFormat = pkg.file.endsWith('.zip') ? pkg.format === 'asar-zip'
      : pkg.format === 'asar-gzip' || (pkg.format === 'git-delta-gzip' && sha256String(pkg.fromSha256))
    if (!validFormat) throw new Error('Invalid update package')
  }
  return manifest as unknown as PortableUpdateManifest
}

export function verifyPortableManifest(envelope: string, publicKey: JsonWebKey): PortableUpdateManifest {
  if (Buffer.byteLength(envelope) > UPDATE_MAX_MANIFEST_BYTES) throw new Error('Update manifest is too large')
  const signed = object(JSON.parse(envelope))
  if (!signed || typeof signed.payload !== 'string' || typeof signed.signature !== 'string') {
    throw new Error('Missing update signature')
  }
  const payload = Buffer.from(signed.payload, 'base64')
  const signature = Buffer.from(signed.signature, 'base64')
  if (!verify('sha256', payload, createPublicKey({ key: publicKey, format: 'jwk' }), signature)) {
    throw new Error('Invalid update signature')
  }
  return parseManifest(JSON.parse(payload.toString('utf8')))
}

export function selectUpdatePackage(
  manifest: PortableUpdateManifest, runtimeHash: string, baseHash: string
): PortableUpdatePackage | undefined {
  if (!manifest.runtimeSha256.includes(runtimeHash) || manifest.target.sha256 === baseHash) return undefined
  return manifest.packages.filter((pkg) => pkg.format !== 'git-delta-gzip' || pkg.fromSha256 === baseHash)
    .sort((a, b) => a.bytes - b.bytes)[0]
}

export function verifyUpdateBytes(bytes: Buffer, expected: Digest): void {
  if (bytes.length !== expected.bytes || createHash('sha256').update(bytes).digest('hex') !== expected.sha256) {
    throw new Error('Update file verification failed')
  }
}

const PORTABLE_ZIP_ENTRY = 'resources/app.asar'

/** Read only the one allowed program file. Nothing from the ZIP is written to disk here. */
export function unpackPortableUpdateZip(bytes: Buffer, expected: Digest): Buffer {
  let seen = false
  const zip = unzipSync(bytes, {
    filter(entry) {
      if (seen || entry.name !== PORTABLE_ZIP_ENTRY || entry.originalSize !== expected.bytes) {
        throw new Error('Invalid portable update ZIP entry')
      }
      seen = true
      return true
    }
  })
  const file = zip[PORTABLE_ZIP_ENTRY]
  if (!file) throw new Error('Missing application archive in the update ZIP')
  const archive = Buffer.from(file.buffer, file.byteOffset, file.byteLength)
  verifyUpdateBytes(archive, expected)
  return archive
}

/** Apply a Git pack delta. Both input sizes and every copy/literal range are checked. */
export function applyUpdateDelta(base: Buffer, delta: Buffer, expectedBytes: number): Buffer {
  let cursor = 0
  const read = () => {
    if (cursor >= delta.length) throw new Error('Truncated update delta')
    return delta[cursor++]
  }
  const readSize = () => {
    let size = 0
    for (let factor = 1; factor <= 128 ** 4; factor *= 128) {
      const byte = read()
      size += (byte & 127) * factor
      if (byte < 128) return size
    }
    throw new Error('Invalid update delta size')
  }
  if (readSize() !== base.length || readSize() !== expectedBytes ||
    !Number.isSafeInteger(expectedBytes) || expectedBytes < 1 || expectedBytes > UPDATE_MAX_ARCHIVE_BYTES) {
    throw new Error('Update delta does not match the selected archive')
  }
  const target = Buffer.alloc(expectedBytes)
  let written = 0
  while (cursor < delta.length) {
    const operation = read()
    if (operation & 128) {
      let offset = 0
      let size = 0
      for (let bit = 0; bit < 4; bit++) if (operation & (1 << bit)) offset += read() * 256 ** bit
      for (let bit = 0; bit < 3; bit++) if (operation & (16 << bit)) size += read() * 256 ** bit
      size ||= 65_536
      if (offset + size > base.length || written + size > target.length) throw new Error('Invalid update delta copy')
      base.copy(target, written, offset, offset + size)
      written += size
    } else {
      if (!operation || cursor + operation > delta.length || written + operation > target.length) {
        throw new Error('Invalid update delta literal')
      }
      delta.copy(target, written, cursor, cursor + operation)
      cursor += operation
      written += operation
    }
  }
  if (written !== target.length) throw new Error('Incomplete update delta')
  return target
}
