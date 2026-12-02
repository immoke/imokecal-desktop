import { app, Notification, shell } from 'electron'
import { getDatabase } from './db/database'
import { SettingsRepo } from './db/repos/settings-repo'
import { mt } from './i18n-main'
import { log } from './log'
import { releaseVersion } from './release-version'
import { describeError, fetchWithTimeout, readTextWithin } from './sync/http'

const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000
const REPO = 'immoke/xrncal-desktop'
const LATEST_URL = 'https://api.github.com/repos/' + REPO + '/releases/latest'
let started = false

export function newerPortableRelease(data: unknown, current: string): string | undefined {
  if (!data || typeof data !== 'object') return
  const { tag_name: tag, draft, prerelease, assets } = data as Record<string, unknown>
  if (draft !== false || prerelease !== false || typeof tag !== 'string' || !Array.isArray(assets)) return
  const match = /^v((?:\d+\.){3}\d+)$/.exec(tag)
  if (!match || !/^(?:\d+\.){3}\d+$/.test(current)) return
  const version = match[1]
  const filename = 'iMoke-Calendar-' + version + '-windows-x64-portable.zip'
  if (!assets.some((asset) => asset?.name === filename && asset.state === 'uploaded')) return

  const previous = current.split('.').map(Number)
  const delta = version.split('.').map((segment, index) => Number(segment) - previous[index]).find(Boolean)
  return delta && delta > 0 ? version : undefined
}

/** Portable builds notify once per release in a running session and link to GitHub. */
export function startAutoUpdates(): void {
  if (started || !app.isPackaged || process.platform !== 'win32') return
  started = true
  let notifiedVersion: string | undefined

  const check = async (): Promise<void> => {
    try {
      if (!new SettingsRepo(getDatabase()).getSetting('checkForUpdates')) return
      const response = await fetchWithTimeout(LATEST_URL, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'iMoke-Calendar' }
      }, 12_000)
      if (!response.ok) throw new Error('GitHub HTTP ' + response.status)
      const release: unknown = JSON.parse(await readTextWithin(response, LATEST_URL, 512_000))
      const version = newerPortableRelease(release, releaseVersion())
      if (!version || notifiedVersion === version || !Notification.isSupported()) return
      notifiedVersion = version
      const notice = new Notification({ title: mt('update.readyTitle', { version }), body: mt('update.portableBody') })
      notice.on('click', () => {
        void shell.openExternal('https://github.com/' + REPO + '/releases/tag/v' + version)
      })
      notice.show()
    } catch (err) {
      log('warn', 'Update check failed: ' + describeError(err))
    }
  }
  void check()
  setInterval(() => void check(), CHECK_INTERVAL_MS)
}
