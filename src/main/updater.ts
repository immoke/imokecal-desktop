import { app, Notification, shell } from 'electron'
import { autoUpdater } from 'electron-updater'
import { getDatabase } from './db/database'
import { SettingsRepo } from './db/repos/settings-repo'
import { mt } from './i18n-main'
import { log } from './log'
import { describeError } from './sync/http'
import { getPortableFolder } from './portable-folder'

/** How often a running app looks for a new release. */
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000
const UPDATE_FEED = { provider: 'github' as const, owner: 'immoke', repo: 'xrncal-desktop' }

let started = false

function checksEnabled(): boolean {
  try {
    return new SettingsRepo(getDatabase()).getSetting('checkForUpdates')
  } catch {
    return false
  }
}

/**
 * Keep an installed build up to date from the project's GitHub releases.
 *
 * Only a packaged build can update itself, and on Linux only an AppImage - a
 * build run from source, or unpacked some other way, has nothing to replace.
 * An installer or AppImage downloads in the background and installs on exit.
 * A portable ZIP instead offers to open the project's downloads. Asking GitHub is the one request the app
 * makes that is not to a calendar provider, so it follows the
 * `checkForUpdates` setting, read again before every check.
 */
export function startAutoUpdates(): void {
  if (started || !app.isPackaged) return
  if (process.platform === 'linux' && !process.env.APPIMAGE) return
  started = true

  const portable = Boolean(getPortableFolder())
  autoUpdater.setFeedURL(UPDATE_FEED)
  autoUpdater.autoDownload = !portable
  autoUpdater.autoInstallOnAppQuit = !portable
  // Offline, rate-limited or no release yet: try again at the next interval.
  // Logged, because a download that fails its checksum lands here too.
  autoUpdater.on('error', (err) => log('warn', `Update check failed: ${describeError(err)}`))
  autoUpdater.on('update-available', (info) => {
    if (!portable) return
    const version = info.releaseName?.replace(/^v(?=\d)/, '') || info.version
    log('info', `Portable update ${version} is available on GitHub Releases`)
    if (!Notification.isSupported()) return
    const notice = new Notification({ title: mt('update.readyTitle', { version }), body: mt('update.portableBody') })
    notice.on('click', () => {
      void shell.openExternal(`https://github.com/${UPDATE_FEED.owner}/${UPDATE_FEED.repo}/releases/latest`)
    })
    notice.show()
  })
  autoUpdater.on('update-downloaded', (info) => {
    const version = info.releaseName?.replace(/^v(?=\d)/, '') || info.version
    log('info', `Update ${version} downloaded; installs on quit`)
    if (!Notification.isSupported()) return
    new Notification({
      title: mt('update.readyTitle', { version }),
      body: mt('update.readyBody')
    }).show()
  })

  const check = (): void => {
    if (checksEnabled()) void autoUpdater.checkForUpdates().catch(() => {})
  }
  check()
  setInterval(check, CHECK_INTERVAL_MS)
}
