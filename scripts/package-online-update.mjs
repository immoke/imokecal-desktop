import { createHash, createPublicKey, verify } from 'node:crypto'
import { Buffer } from 'node:buffer'
import console from 'node:console'
import process from 'node:process'
import { spawnSync } from 'node:child_process'
import { createReadStream, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { URL, fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { zipSync } from 'fflate'

const root = fileURLToPath(new URL('..', import.meta.url))
const asar = createRequire(import.meta.url)('@electron/asar')
const product = 'imokecal-desktop'
const maxArchive = 256 * 1024 * 1024
const maxPackage = 128 * 1024 * 1024
const versionPattern = /^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){3}$/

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
  const excluded = new Set(['portable.flag', 'portable-preview.flag', 'version', product + '.exe',
    'resources/app.asar', 'resources/default_app.asar', 'resources/imokecal-update.exe', 'resources/imokecal-runtime.json'])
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
      !(await stat(resources(directory, 'imokecal-update.exe'))).isFile() ||
      !(await stat(join(directory, 'portable.flag'))).isFile()) {
    throw new Error('This build does not contain the Windows update helper or matching runtime descriptor.')
  }
  return metadata.electron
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

async function writeUpdate(output, version, name, packageBytes, envelope) {
  await mkdir(output, { recursive: true })
  const stage = await mkdtemp(join(output, '.portable-update-'))
  try {
    const stagedVersion = join(stage, version)
    await mkdir(stagedVersion)
    await writeFile(join(stagedVersion, name), packageBytes, { flag: 'wx' })
    const stagedManifest = join(stage, 'latest-zip.json')
    await writeFile(stagedManifest, envelope, { flag: 'wx' })
    try {
      await rename(stagedVersion, join(output, version))
    } catch (error) {
      const existing = await readFile(join(output, version, name)).catch(() => undefined)
      if (!existing || !existing.equals(packageBytes)) throw error
    }
    await rename(stagedManifest, join(output, 'latest-zip.json'))
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

async function run() {
  const { values } = parseArgs({ options: {
    target: { type: 'string' }, base: { type: 'string', multiple: true }, out: { type: 'string' },
    'signing-key': { type: 'string' }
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
  if ((await stat(targetArchive)).size > maxArchive) throw new Error('The application archive exceeds the updater size limit.')
  const file = await readFile(targetArchive)

  const nativeFiles = await runtimeFiles(target)
  const runtimeChecksums = await Promise.all(nativeFiles.map((name) => fileHash(join(target, name))))
  const runtimeSha256 = new Set()
  for (const directory of values.base) {
    const base = resolve(directory)
    if (await runtimeInfo(base) !== targetRuntime) throw new Error('Electron changed. Publish a full portable package for this runtime.')
    for (const [index, name] of nativeFiles.entries()) {
      if (await fileHash(join(base, name)) !== runtimeChecksums[index]) {
        throw new Error('A runtime file changed outside app.asar: ' + name + '. Publish a full portable package.')
      }
    }
    runtimeSha256.add(await fileHash(join(base, product + '.exe')))
    const previousArchive = resources(base, 'app.asar')
    if (!isNewer(version, archiveVersion(previousArchive))) throw new Error('The target version must be newer than every base version.')
  }

  const name = product + '-' + version + '-windows-x64-update.zip'
  const packageBytes = Buffer.from(zipSync({ 'resources/app.asar': file }, { mtime: new Date(2000, 0, 1) }))
  if (packageBytes.length > maxPackage) throw new Error('The update ZIP exceeds the updater size limit.')
  const entry = { file: version + '/' + name, format: 'asar-zip', ...digest(packageBytes) }
  const manifest = { schema: 1, product, version, runtimeSha256: [...runtimeSha256], target: digest(file), packages: [entry] }
  const privateFile = resolve(values['signing-key'] ?? join(root, '.update-signing/private-key.dpapi'))
  await writeUpdate(output, version, name, packageBytes, sign(manifest, privateFile))
  console.log(JSON.stringify({
    version, manifest: join(output, 'latest-zip.json'), zip: join(output, version, name), bytes: entry.bytes
  }, null, 2))
}

run().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
