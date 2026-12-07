import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { passwordStoreSwitch } from './password-store'
import { registerIpcHandlers } from './ipc'
import { loadCredentialsFile } from './load-credentials'
import { adoptLegacyUserData, packagedProfileDirectory } from './adopt-legacy-userdata'
import { closeDatabase, getDatabase } from './db/database'
import { SettingsRepo, setSystemDefaults } from './db/repos/settings-repo'
import { hasTray, setupTray } from './tray'
import { initLog, log } from './log'
import { startAutoBackups } from './auto-backup'
import { describeError, setHttpTransport } from './sync/http'
import { NetworkProxy } from './network-proxy'
import { registerReminderIpcHandlers } from './ipc/reminders-ipc'
import { getSyncWorker } from './ipc/auth-sync-ipc'
import { denyUnusedPermissions, devServerUrl, guardIpcSenders, lockDownContents } from './web-contents-guard'
import { refreshHolidayCalendars } from './holidays/holiday-subscription'
import { checkForUpdatesAtStartup, portableUpdateInProgress } from './portable-update'
import { defaultsForSystem } from '@shared/locale-defaults'
import { windowsShortDateFormat } from './system-date-format'
import { IPC_CHANNELS } from '@shared/ipc-contract'
import { applySavedSettingEffects } from './setting-effects'
import { windowBackground } from './window-background'
import { APP_NAME, WINDOW_ICON, registerWindowsShortcut, setWindowsProcessIdentity, setWindowsTaskbarIdentity } from './app-icon'
import { START_HIDDEN_ARG } from './launch-at-login'
import { noticeRunningInTray, settleExistingProfile } from './first-run'
import { icsPathsIn, queueOpenedFiles, setOpenedFileNotifier } from './opened-ics-files'
import { openDatabaseOrQuit } from './startup-database'
import { mt, setMainLocale } from './i18n-main'
import { getPortableFolder } from './portable-folder'
import { releaseVersion } from './release-version'

// Set the portable profile before Electron creates a session.
// Keep the existing profile and saved credentials under the stable storage name.
const portableExeDir = getPortableFolder()
if (portableExeDir && portableUpdateInProgress(process.resourcesPath)) {
  setMainLocale(Intl.DateTimeFormat().resolvedOptions().locale.startsWith('zh') ? 'zh-CN' : 'en')
  dialog.showErrorBox('iMoke Calendar', mt('update.inProgress'))
  app.exit(0)
}
if (app.isPackaged && !portableExeDir) {
  const profile = packagedProfileDirectory(app.getPath('appData'))
  mkdirSync(profile, { recursive: true })
  app.setPath('userData', profile)
}
if (portableExeDir) {
  const session = join(portableExeDir, 'session')
  try {
    mkdirSync(session, { recursive: true })
    app.setPath('userData', portableExeDir)
    app.setPath('sessionData', session)
  } catch (error) {
    dialog.showErrorBox('Could not open the portable data folder', `${portableExeDir}\n\n${describeError(error)}`)
    app.exit(1)
  }
}

// The UI tests (e2e/) run the app on a throwaway profile. The single-instance
// lock and the database both live in it, so a test run neither touches the real
// profile nor quits because the installed app is already running. They run the
// unpackaged build; an installed one keeps its profile where it belongs.
if (!app.isPackaged && process.env.IMOKECAL_USER_DATA_DIR) app.setPath('userData', process.env.IMOKECAL_USER_DATA_DIR)

// Match the Windows app identity used for window grouping and notifications.
app.setName(APP_NAME)
setWindowsProcessIdentity()

// An installed build will not run with a debugging port or inspector open:
// either would let any program running as the user drive the window that
// holds the bridge to every calendar and the saved sign-ins. (The build's
// fuses already ignore --inspect; this covers Chromium's own switches.)
if (app.isPackaged && ['remote-debugging-port', 'remote-debugging-pipe', 'inspect', 'inspect-brk'].some((s) => app.commandLine.hasSwitch(s))) {
  app.exit(1)
}

// Save passwords to the system keyring on desktops Electron doesn't recognise (Hyprland and
// other Wayland compositors), where it would otherwise fall back to basic_text and refuse.
const passwordStore = passwordStoreSwitch(process.platform, process.env.XDG_CURRENT_DESKTOP, (s) => app.commandLine.hasSwitch(s))
if (passwordStore) app.commandLine.appendSwitch('password-store', passwordStore)

// Enforce single instance lock
const gotTheLock = app.requestSingleInstanceLock()

if (!gotTheLock) {
  app.quit()
} else {
  let mainWindow: BrowserWindow | null = null
  let mainWindowReady = false
  let initializationComplete = false
  let openRequestedDuringStartup = false
  // Set once a real quit has begun (tray menu, Ctrl+Q, an update), so the
  // window closing on the way out is not mistaken for "hide in the tray".
  let isQuitting = false

  /** Whether closing the window should leave the app running in the tray. */
  function keepsRunningWhenClosed(): boolean {
    if (!hasTray()) return false
    try {
      return new SettingsRepo(getDatabase()).getSetting('closeToTray')
    } catch {
      return true
    }
  }

  function createWindow(): void {
    const window = new BrowserWindow({
      width: 1240,
      height: 820,
      minWidth: 860,
      minHeight: 580,
      show: false,
      autoHideMenuBar: true,
      // In the theme the renderer is about to draw, so it opens without a flash.
      backgroundColor: windowBackground(),
      icon: WINDOW_ICON,
      title: APP_NAME,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true
      }
    })
    mainWindow = window
    mainWindowReady = false

    setWindowsTaskbarIdentity(window)

    window.once('ready-to-show', () => {
      if (mainWindow !== window || isQuitting) return
      mainWindowReady = true
      window.show()
    })

    // Closing the window destroys it (its memory goes with it), but the app
    // carries on in the tray so reminders and sync keep running - the usual
    // calendar-app behaviour, and the only one under which a reminder can ring
    // with the window shut. Forget the dead window so the next request builds a
    // new one instead of calling into a destroyed object. Without a tray, or
    // with the setting off, closing the window quits as it used to.
    window.on('closed', () => {
      if (mainWindow !== window) return
      mainWindow = null
      mainWindowReady = false
      if (isQuitting) return
      if (keepsRunningWhenClosed()) {
        try {
          noticeRunningInTray(getDatabase())
        } catch {
          // No database: no notice, the app still runs.
        }
        return
      }
      app.quit()
    })

    // Adaptive sync polling on focus/blur; also sync right away when the user comes back
    window.on('focus', () => {
      const worker = getSyncWorker()
      worker?.setFocusState(true)
      worker?.triggerSync().catch(() => {})
    })

    window.on('blur', () => {
      getSyncWorker()?.setFocusState(false)
    })

    // Links open in the browser (web and mail addresses only: event text comes
    // from providers, and openExternal launches whatever handles a scheme), and
    // nothing navigates the window away from the app, which would leave the
    // preload bridge in a page that is not ours.
    lockDownContents(window.webContents)

    // Load URL in dev or index.html in production
    const devServer = devServerUrl()
    if (devServer) {
      window.loadURL(devServer)
    } else {
      window.loadFile(join(__dirname, '../renderer/index.html'))
    }
  }

  /**
   * Bring the main window to the front, building a new one if it was closed.
   * Everything that means "open imokecal" goes through here: launching it again,
   * the tray's Open item. Each used to poke the
   * first window it was given; once that window had been closed while the tray
   * kept the app alive, launching threw "Object has been destroyed" in a modal
   * error box and the tray item silently did nothing - the app was stuck until
   * it was killed.
   */
  function showMainWindow(): void {
    if (isQuitting) return
    // A second launch can arrive after Electron is ready but while storage and
    // IPC are still being initialized. Let the startup path open the window.
    if (!initializationComplete) {
      openRequestedDuringStartup = true
      return
    }
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow()
      return // shown on ready-to-show
    }
    if (!mainWindowReady) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  }

  function toggleMainWindow(): void {
    if (isQuitting) return
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized()) {
      mainWindow.hide()
      return
    }
    showMainWindow()
  }

  // Launching again while running opens the existing app instead of a second
  // copy - and hands over any .ics file it was asked to open.
  app.on('second-instance', (_event, argv) => {
    showMainWindow()
    queueOpenedFiles(icsPathsIn(argv))
  })

  setOpenedFileNotifier(() => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(IPC_CHANNELS.ICS.FILE_OPENED)
  })

  app.on('before-quit', () => {
    isQuitting = true
  })

  app.whenReady().then(async () => {
    initLog(join(app.getPath('userData'), 'logs'))
    log(
      'info',
      `imokecal-desktop ${releaseVersion()} starting (${process.platform} ${process.arch}, Electron ${process.versions.electron}${app.isPackaged ? '' : ', unpackaged'})`
    )
    logCrashes()
    try {
      registerWindowsShortcut()
    } catch (err) {
      log('warn', `Could not register the Windows Start menu shortcut: ${describeError(err)}`)
    }

    try {
      adoptLegacyUserData(app.getPath('userData'), Boolean(portableExeDir))
    } catch (error) {
      dialog.showErrorBox('Could not migrate the existing calendar', describeError(error))
      app.exit(1)
      return
    }
    loadCredentialsFile()
    // A setting nobody has chosen follows the computer: its language when the
    // app has it, its clock, the day its weeks start on.
    const systemDefaults = defaultsForSystem(app.getPreferredSystemLanguages()[0], app.getSystemLocale())
    const dateFormat = await windowsShortDateFormat()
    if (dateFormat) systemDefaults.dateFormat = dateFormat
    setSystemDefaults(systemDefaults)

    // Without a database there is no app to open (every IPC handler reads it):
    // say so, in the computer's language, and quit rather than linger unseen.
    setMainLocale(systemDefaults.locale ?? 'en')
    const db = openDatabaseOrQuit(app.getPath('userData'), {
      showErrorBox: (title, content) => dialog.showErrorBox(title, content),
      exit: (code) => app.exit(code)
    })
    if (!db) return
    const networkProxy = new NetworkProxy(db)
    setHttpTransport(networkProxy.fetch)
    if (!(await networkProxy.start())) log('warn', 'Could not load the saved network proxy settings')
    try {
      refreshHolidayCalendars(db)
      settleExistingProfile(db)
    } catch (err) {
      log('error', `Startup could not finish preparing the database: ${describeError(err)}`)
    }
    applySavedSettingEffects()

    // Before any handler: every request must come from the app's own page.
    guardIpcSenders()
    denyUnusedPermissions()
    registerIpcHandlers()
    ipcMain.handle(IPC_CHANNELS.NETWORK.GET_PROXY, () => networkProxy.getState())
    ipcMain.handle(IPC_CHANNELS.NETWORK.SAVE_PROXY, (_event, input: unknown) => networkProxy.save(input))
    ipcMain.handle(IPC_CHANNELS.NETWORK.TEST_PROXY, (_event, input: unknown) => networkProxy.test(input))
    registerReminderIpcHandlers(showMainWindow)
    try {
      setupTray(showMainWindow, toggleMainWindow)
    } catch {
      // No system tray on this desktop - the app runs without one.
    }

    // Start in the tray when requested and a tray icon is available.
    initializationComplete = true
    if (openRequestedDuringStartup || !(process.argv.includes(START_HIDDEN_ARG) && hasTray())) showMainWindow()
    queueOpenedFiles(icsPathsIn(process.argv.slice(1)))

    app.on('activate', () => showMainWindow())
    checkForUpdatesAtStartup()
    startAutoBackups(app.getPath('userData'))
  })

  /** Into the log: a window's page that died, a helper process that crashed,
   *  and a promise rejected with nobody to catch it - each otherwise leaves
   *  no trace in an installed build. */
  function logCrashes(): void {
    app.on('render-process-gone', (_event, contents, details) => {
      log('error', `A window stopped (${details.reason}, exit code ${details.exitCode}): ${contents.getURL().split('#')[0]}`)
    })
    app.on('child-process-gone', (_event, details) => {
      if (details.reason === 'clean-exit') return
      log('error', `The ${details.type} process stopped (${details.reason}, exit code ${details.exitCode})`)
    })
    process.on('unhandledRejection', (reason) => {
      console.error('Unhandled rejection:', reason)
      log('error', `Unhandled rejection: ${reason instanceof Error ? (reason.stack ?? describeError(reason)) : String(reason)}`)
    })
  }

  // Closing windows never quits by itself: the main window's 'closed' handler
  // decides whether to keep running in the tray or quit.
  app.on('window-all-closed', () => {})

  app.on('will-quit', () => {
    closeDatabase()
  })
}
