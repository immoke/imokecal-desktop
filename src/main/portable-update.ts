import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, createReadStream, openSync, promises } from 'node:original-fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import { app, BrowserWindow, dialog, shell } from 'electron'
import { PROJECT_WEBSITE, UPDATE_DIRECTORY } from '@shared/app-identity'
import { getDatabase } from './db/database'
import { SettingsRepo } from './db/repos/settings-repo'
import { getMainLocale, mt } from './i18n-main'
import { log } from './log'
import { getPortableFolder } from './portable-folder'
import {
  applyUpdateDelta, isNewerUpdateVersion, selectUpdatePackage, unpackPortableUpdateZip, UPDATE_MAX_ARCHIVE_BYTES,
  UPDATE_MAX_MANIFEST_BYTES, verifyPortableManifest, verifyUpdateBytes, type PortableUpdatePackage
} from './portable-update-format'
import { appUserAgent, releaseVersion } from './release-version'
import { describeError, fetchWithTimeout, readBytesWithin, readTextWithin } from './sync/http'
import publicKey from './update-public-key.json'
import { checkPublishedRelease, RELEASES_PAGE } from './updater'

const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000
const UPDATE_MANIFEST_FILES = ['latest-zip.json', 'latest.json']
const decompress = promisify(gunzip)
const UPDATE_LOCK = '.imokecal-update.lock'
const UPDATE_HELPER = 'imokecal-update.exe'

// Read and stage app.asar as a physical file outside Electron's virtual filesystem.
const { access, mkdtemp, readFile, rm, rmdir, stat, writeFile } = promises

let started = false
let busy = false
let notifiedVersion: string | undefined

/** The updater locks this file exclusively only while it is changing the archive. */
export function portableUpdateInProgress(resources: string): boolean {
  try {
    closeSync(openSync(join(resources, UPDATE_LOCK), 'r'))
    return false
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ENOENT'
  }
}

async function fileHash(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

const updateHeaders = () => ({ 'User-Agent': appUserAgent() })

async function fetchManifest(): Promise<{ envelope: string; data: ReturnType<typeof verifyPortableManifest> } | undefined> {
  for (const name of UPDATE_MANIFEST_FILES) {
    const url = UPDATE_DIRECTORY + name
    const response = await fetchWithTimeout(url, {
      redirect: 'error', headers: { ...updateHeaders(), 'Cache-Control': 'no-cache' }
    }, 12_000)
    if (response.status === 404) {
      await response.body?.cancel().catch(() => {})
      continue
    }
    if (!response.ok) throw new Error(`Update site HTTP ${response.status}`)
    const envelope = await readTextWithin(response, url, UPDATE_MAX_MANIFEST_BYTES, 12_000)
    return { envelope, data: verifyPortableManifest(envelope, publicKey) }
  }
  return undefined
}

function message(options: Electron.MessageBoxOptions): Promise<Electron.MessageBoxReturnValue> {
  const parent = BrowserWindow.getFocusedWindow()
  return parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options)
}

function sizeLabel(bytes: number): string {
  return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

async function offerFullDownload(version: string, page: string): Promise<void> {
  const { response } = await message({
    type: 'info', message: mt('update.readyTitle', { version }), detail: mt('update.portableBody'),
    buttons: [mt('update.downloadFull'), mt('update.later')], cancelId: 1
  })
  if (response === 0) await shell.openExternal(page)
}

async function installPortableUpdate(
  latest: NonNullable<Awaited<ReturnType<typeof fetchManifest>>>,
  selected: PortableUpdatePackage,
  currentAsar: string,
  baseHash: string,
  helper: string
): Promise<void> {
  const url = UPDATE_DIRECTORY + selected.file
  const response = await fetchWithTimeout(url, { redirect: 'error', headers: updateHeaders() }, 30_000)
  if (!response.ok) throw new Error(`Update package HTTP ${response.status}`)
  const compressed = Buffer.from(await readBytesWithin(response, url, selected.bytes, 180_000))
  verifyUpdateBytes(compressed, selected)
  const targetDigest = latest.data.target
  let archive = selected.format === 'asar-zip'
    ? unpackPortableUpdateZip(compressed, targetDigest)
    : await decompress(compressed, {
      maxOutputLength: selected.format === 'asar-gzip' ? targetDigest.bytes : UPDATE_MAX_ARCHIVE_BYTES + 4 * 1024 * 1024
    })
  if (selected.format === 'git-delta-gzip') {
    if ((await stat(currentAsar)).size > UPDATE_MAX_ARCHIVE_BYTES) throw new Error('Installed archive exceeds the delta limit')
    archive = applyUpdateDelta(await readFile(currentAsar), archive, targetDigest.bytes)
  }
  if (selected.format !== 'asar-zip') verifyUpdateBytes(archive, targetDigest)

  const stage = await mkdtemp(join(process.resourcesPath, '.imokecal-update-'))
  try {
    await writeFile(join(stage, 'app.asar'), archive, { flag: 'wx', flush: true })
    await writeFile(join(stage, 'latest.json'), latest.envelope, { flag: 'wx' })
    await writeFile(join(stage, 'request.json'), JSON.stringify({
      currentVersion: releaseVersion(), baseSha256: baseHash, locale: getMainLocale()
    }), { flag: 'wx' })
    const child = spawn(helper, [process.pid.toString(), stage], { detached: true, stdio: 'ignore' })
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve)
      child.once('error', reject)
    })
    child.unref()
  } catch (error) {
    for (const name of ['app.asar', 'latest.json', 'request.json']) {
      await rm(join(stage, name), { force: true }).catch(() => {})
    }
    await rmdir(stage).catch(() => {})
    throw error
  }
  app.quit()
}

export async function checkForPortableUpdate(manual: boolean): Promise<void> {
  if (busy) return
  if (process.platform !== 'win32' || !app.isPackaged) {
    if (manual) await message({ type: 'info', message: mt('update.portableOnly') })
    return
  }
  busy = true
  let userAccepted = false
  try {
    const current = releaseVersion()
    const latest = await fetchManifest()
    const version = latest?.data.version ?? await checkPublishedRelease(current)
    if (!version || !isNewerUpdateVersion(version, current)) {
      if (manual) await message({ type: 'info', message: mt('update.upToDate') })
      return
    }
    if (!manual && notifiedVersion === version) return
    notifiedVersion = version
    if (!latest || !getPortableFolder()) {
      await offerFullDownload(version, latest ? PROJECT_WEBSITE + '#download' : RELEASES_PAGE + '/tag/v' + version)
      return
    }

    const helper = join(process.resourcesPath, UPDATE_HELPER)
    const currentAsar = join(process.resourcesPath, 'app.asar')
    const [runtimeHash, baseHash] = await Promise.all([fileHash(app.getPath('exe')), fileHash(currentAsar)])
    const selected = selectUpdatePackage(latest.data, runtimeHash, baseHash)
    if (!selected || !(await access(helper).then(() => true, () => false))) {
      await offerFullDownload(version, PROJECT_WEBSITE + '#download')
      return
    }
    const { response } = await message({
      type: 'info', message: mt('update.readyTitle', { version }),
      detail: mt('update.incrementalBody', { size: sizeLabel(selected.bytes) }),
      buttons: [mt('update.install'), mt('update.later')], cancelId: 1
    })
    if (response !== 0) return
    userAccepted = true
    await installPortableUpdate(latest, selected, currentAsar, baseHash, helper)
  } catch (error) {
    log('warn', 'Portable update failed: ' + describeError(error))
    if (manual || userAccepted) await message({ type: 'error', message: mt('update.failed') })
  } finally {
    busy = false
  }
}

export function startAutoUpdates(): void {
  if (started || !app.isPackaged || process.platform !== 'win32') return
  started = true
  const check = () => {
    if (new SettingsRepo(getDatabase()).getSetting('checkForUpdates')) void checkForPortableUpdate(false)
  }
  void check()
  setInterval(check, CHECK_INTERVAL_MS).unref()
}
