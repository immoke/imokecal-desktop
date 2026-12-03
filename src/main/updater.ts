import { PRODUCT_NAME, REPOSITORY } from '@shared/app-identity'
import { app, Notification, shell } from 'electron'
import { getDatabase } from './db/database'
import { SettingsRepo } from './db/repos/settings-repo'
import { mt } from './i18n-main'
import { log } from './log'
import { releaseVersion } from './release-version'
import { describeError, fetchWithTimeout, readTextWithin } from './sync/http'

const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000
const LATEST_URL = 'https://api.github.com/repos/' + REPOSITORY + '/releases/latest'
let started = false

function newerVersion(tag: unknown, current: string): string | undefined {
  if (typeof tag !== 'string' || !/^(?:\d+\.){3}\d+$/.test(current)) return
  const match = /^v((?:\d+\.){3}\d+)$/.exec(tag)
  if (!match) return
  const version = match[1]
  const previous = current.split('.').map(Number)
  const delta = version.split('.').map((part, index) => Number(part) - previous[index]).find(Boolean)
  return delta && delta > 0 ? version : undefined
}

function portableAssetNames(version: string): string[] {
  const suffix = '-' + version + '-windows-x64-portable.zip'
  return [PRODUCT_NAME + suffix, 'iMoke-Calendar' + suffix]
}

export function newerPortableRelease(data: unknown, current: string): string | undefined {
  if (!data || typeof data !== 'object') return
  const { tag_name: tag, draft, prerelease, assets } = data as Record<string, unknown>
  if (draft !== false || prerelease !== false || !Array.isArray(assets)) return
  const version = newerVersion(tag, current)
  if (!version) return
  const names = portableAssetNames(version)
  return assets.some((asset) => names.includes(asset?.name) && asset.state === 'uploaded') ? version : undefined
}

const RELEASES_PAGE = 'https://github.com/' + REPOSITORY + '/releases'

/** The public release page still serves when the anonymous API limit is reached. */
async function latestPortableFromWeb(current: string): Promise<string | undefined> {
  const latest = await fetchWithTimeout(RELEASES_PAGE + '/latest', { method: 'HEAD', redirect: 'manual' }, 12_000)
  const destination = latest.headers.get('location')
  const tagPrefix = RELEASES_PAGE + '/tag/'
  const version = destination?.startsWith(tagPrefix) ? newerVersion(destination.slice(tagPrefix.length), current) : undefined
  if (!version) return
  for (const name of portableAssetNames(version)) {
    const url = RELEASES_PAGE + '/download/v' + version + '/' + name
    const asset = await fetchWithTimeout(url, { method: 'HEAD', redirect: 'manual' }, 12_000)
    const location = asset.headers.get('location') ?? ''
    if (asset.ok || (asset.status === 302 && location.startsWith('https://release-assets.githubusercontent.com/'))) return version
  }
  return undefined
}

async function checkPublishedRelease(current: string): Promise<string | undefined> {
  const response = await fetchWithTimeout(LATEST_URL, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': PRODUCT_NAME }
  }, 12_000)
  if (response.status === 403 || response.status === 429) return latestPortableFromWeb(current)
  if (!response.ok) throw new Error('GitHub HTTP ' + response.status)
  const release: unknown = JSON.parse(await readTextWithin(response, LATEST_URL, 512_000))
  return newerPortableRelease(release, current)
}

/** Portable builds notify once per release in a running session and link to GitHub. */
export function startAutoUpdates(): void {
  if (started || !app.isPackaged || process.platform !== 'win32') return
  started = true
  let notifiedVersion: string | undefined

  const check = async (): Promise<void> => {
    try {
      if (!new SettingsRepo(getDatabase()).getSetting('checkForUpdates')) return
      const version = await checkPublishedRelease(releaseVersion())
      if (!version || notifiedVersion === version || !Notification.isSupported()) return
      notifiedVersion = version
      const notice = new Notification({ title: mt('update.readyTitle', { version }), body: mt('update.portableBody') })
      notice.on('click', () => {
        void shell.openExternal(RELEASES_PAGE + '/tag/v' + version)
      })
      notice.show()
    } catch (err) {
      log('warn', 'Update check failed: ' + describeError(err))
    }
  }
  void check()
  setInterval(() => void check(), CHECK_INTERVAL_MS)
}
