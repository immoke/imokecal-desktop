import { createHash, createPublicKey, verify } from 'node:crypto'
import { Buffer } from 'node:buffer'
import console from 'node:console'
import process from 'node:process'
import { spawnSync } from 'node:child_process'
import { createReadStream, readFileSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { URL, fileURLToPath } from 'node:url'
import { gzipSync, inflateSync } from 'node:zlib'
import { parseArgs } from 'node:util'

const root = fileURLToPath(new URL('..', import.meta.url))
const asar = createRequire(import.meta.url)('@electron/asar')
const product = 'imokecal-desktop'
const maxArchive = 256 * 1024 * 1024
const maxPackage = 128 * 1024 * 1024
const versionPattern = /^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){3}$/
const base85 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#$%&()*+-;<=>?@^_' +
  String.fromCharCode(96) + '{|}~'

const resources = (directory, file) => join(directory, 'resources', file)
const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex')
const digest = (buffer) => ({ bytes: buffer.length, sha256: sha256(buffer) })

async function fileHash(file) {
  const checksum = createHash('sha256')
  for await (const chunk of createReadStream(file)) checksum.update(chunk)
  return checksum.digest('hex')
}

function isNewer(candidate, previous) {
  const from = previous.split('.').map(Number)
  return (candidate.split('.').map((value, i) => Number(value) - from[i]).find(Boolean) ?? 0) > 0
}

function archiveVersion(file) {
  const metadata = JSON.parse(asar.extractFile(file, 'package.json').toString('utf8'))
  if (metadata.name !== product || !versionPattern.test(metadata.shortVersion)) {
    throw new Error('The ASAR must contain an iMoke Calendar build with a four-part public version.')
  }
  return metadata.shortVersion
}

async function runtimeFiles(directory, relative = '') {
  const entries = await readdir(join(directory, relative), { withFileTypes: true })
  const excluded = new Set(['portable.flag', product + '.exe', 'resources/app.asar',
    'resources/imokecal-update.exe', 'resources/imokecal-runtime.json'])
  const files = []
  for (const entry of entries) {
    const name = relative ? relative + '/' + entry.name : entry.name
    if (excluded.has(name)) continue
    if (entry.isDirectory()) files.push(...await runtimeFiles(directory, name))
    else if (entry.isFile()) files.push(name)
    else throw new Error('The target package contains a link: ' + name)
  }
  return files
}

async function runtimeInfo(directory) {
  const metadata = JSON.parse(await readFile(resources(directory, 'imokecal-runtime.json'), 'utf8'))
  if (typeof metadata.electron !== 'string' || metadata.architecture !== 'x64' || metadata.updaterProtocol !== 1 ||
      !(await stat(resources(directory, 'imokecal-update.exe'))).isFile()) {
    throw new Error('This build does not contain the Windows update helper or matching runtime descriptor.')
  }
  return metadata.electron
}

function decodeBase85Line(line) {
  const lead = line.charCodeAt(0)
  const length = lead >= 97 && lead <= 122 ? lead - 70 : lead - 64
  if (length < 1 || length > 52 || line.length !== 1 + Math.ceil(length / 4) * 5) {
    throw new Error('Invalid Git delta encoding.')
  }
  const bytes = Buffer.alloc(Math.ceil(length / 4) * 4)
  for (let offset = 1, output = 0; offset < line.length; offset += 5, output += 4) {
    let value = 0
    for (let i = 0; i < 5; i++) {
      const digit = base85.indexOf(line[offset + i])
      if (digit < 0) throw new Error('Invalid Git delta character.')
      value = value * 85 + digit
    }
    bytes.writeUInt32BE(value, output)
  }
  return bytes.subarray(0, length)
}

function makeDelta(before, after) {
  const result = spawnSync('git', ['diff', '--no-index', '--binary', '--', before, after], {
    encoding: 'utf8', windowsHide: true, maxBuffer: 96 * 1024 * 1024
  })
  if (result.error || result.status !== 1) {
    throw new Error('Git could not create the update difference: ' + (result.error?.message || result.stderr))
  }
  const lines = result.stdout.split(/\r?\n/)
  const header = lines.indexOf('GIT binary patch')
  if (header < 0 || !/^delta \d+$/.test(lines[header + 1])) return undefined
  const data = []
  for (let i = header + 2; lines[i]; i++) data.push(decodeBase85Line(lines[i]))
  const delta = inflateSync(Buffer.concat(data), { maxOutputLength: maxArchive + 4 * 1024 * 1024 })
  if (delta.length !== Number(lines[header + 1].slice(6))) throw new Error('Unexpected Git delta size.')
  return gzipSync(delta, { level: 9 })
}

function sign(manifest, privateFile) {
  const data = JSON.stringify(manifest)
  const result = spawnSync('pwsh', ['-NoProfile', '-File', join(root, 'scripts/sign-update-payload.ps1'), privateFile], {
    input: data, encoding: 'utf8', windowsHide: true
  })
  if (result.error || result.status !== 0) throw new Error('Update signing failed: ' + (result.error?.message || result.stderr))
  const payload = Buffer.from(data)
  const signature = Buffer.from(result.stdout.trim(), 'base64')
  const publicKey = JSON.parse(readFileSync(join(root, 'src/main/update-public-key.json'), 'utf8'))
  if (!verify('sha256', payload, createPublicKey({ key: publicKey, format: 'jwk' }), signature)) {
    throw new Error('The signing key does not match the key embedded in the updater.')
  }
  return JSON.stringify({ payload: payload.toString('base64'), signature: signature.toString('base64') }) + '\n'
}

async function run() {
  const { values } = parseArgs({ options: {
    target: { type: 'string' }, base: { type: 'string', multiple: true }, out: { type: 'string' },
    'signing-key': { type: 'string' }, 'delta-only': { type: 'boolean' }
  } })
  if (!values.target || !values.out || !values.base?.length || values.base.length > 16) {
    throw new Error('Usage: node scripts/package-online-update.mjs --target <fresh win-unpacked> --base <installed release directory> --out <website updates directory>')
  }
  const target = resolve(values.target)
  const output = resolve(values.out)
  if ((await readdir(target)).some((name) => /^imokecal\.sqlite(?:$|-)/.test(name))) {
    throw new Error('Use a fresh target build directory, without a user database.')
  }
  const targetRuntime = await runtimeInfo(target)
  const targetArchive = resources(target, 'app.asar')
  const version = archiveVersion(targetArchive)
  const file = await readFile(targetArchive)
  if (file.length > maxArchive) throw new Error('The application archive exceeds the updater size limit.')
  const complete = gzipSync(file, { level: 9 })
  if (!values['delta-only'] && complete.length > maxPackage) throw new Error('The compressed application exceeds the updater limit.')

  const nativeFiles = await runtimeFiles(target)
  const runtimeChecksums = await Promise.all(nativeFiles.map((name) => fileHash(join(target, name))))
  const manifest = { schema: 1, product, version, runtimeSha256: [], target: digest(file), packages: [] }
  const payloads = new Map()
  function addPackage(name, format, payload, baseHash = undefined) {
    const entry = { file: version + '/' + name, format, ...digest(payload), ...(baseHash && { fromSha256: baseHash }) }
    manifest.packages.push(entry)
    payloads.set(name, payload)
  }

  const processedArchives = new Set()
  for (const directory of values.base) {
    const base = resolve(directory)
    if (await runtimeInfo(base) !== targetRuntime) throw new Error('Electron changed. Publish a full portable package for this runtime.')
    for (const [index, name] of nativeFiles.entries()) {
      if (await fileHash(join(base, name)) !== runtimeChecksums[index]) {
        throw new Error('A runtime file changed outside app.asar: ' + name + '. Publish a full portable package.')
      }
    }
    const exeHash = await fileHash(join(base, product + '.exe'))
    if (!manifest.runtimeSha256.includes(exeHash)) manifest.runtimeSha256.push(exeHash)
    const previousArchive = resources(base, 'app.asar')
    if (!isNewer(version, archiveVersion(previousArchive))) throw new Error('The target version must be newer than every base version.')
    const previousHash = await fileHash(previousArchive)
    if (processedArchives.has(previousHash)) continue
    processedArchives.add(previousHash)
    const delta = makeDelta(previousArchive, targetArchive)
    if (delta && delta.length < complete.length && delta.length <= maxPackage) {
      addPackage('delta-' + previousHash + '.gz', 'git-delta-gzip', delta, previousHash)
    } else if (values['delta-only']) {
      throw new Error('No smaller delta for this base. Omit --delta-only to include an application archive.')
    }
  }
  if (!values['delta-only']) addPackage('app.asar.gz', 'asar-gzip', complete)

  const privateFile = resolve(values['signing-key'] ?? join(root, '.update-signing/private-key.dpapi'))
  const envelope = sign(manifest, privateFile)
  await mkdir(output, { recursive: true })
  const versionFolder = join(output, version)
  await mkdir(versionFolder)
  for (const [name, payload] of payloads) await writeFile(join(versionFolder, name), payload, { flag: 'wx' })
  const staging = join(output, 'latest.' + process.pid + '.tmp')
  await writeFile(staging, envelope, { flag: 'wx' })
  await rename(staging, join(output, 'latest.json'))
  console.log(JSON.stringify({ version, output, packages: manifest.packages.map(({ file, bytes }) => ({ file, bytes })) }, null, 2))
}

run().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
