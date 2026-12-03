import { app, BrowserWindow, ipcMain, Menu, nativeImage, screen, Tray, type Rectangle } from 'electron'
import { join } from 'node:path'
import { IPC_CHANNELS } from '@shared/ipc-contract'
import { APP_ICON_ICO, APP_ICON_PNG, APP_NAME } from './app-icon'
import { mt, loadMainLocaleFromDb } from './i18n-main'
import { devServerUrl, lockDownContents } from './web-contents-guard'
import { windowBackground } from './window-background'

const WINDOWS_TRAY_BLUR_DELAY_MS = 150

let trayInstance: Tray | null = null
let panel: BrowserWindow | null = null
let panelView: 'agenda' | 'menu' | null = null
let openMain: () => void = () => {}

function buildMenu(): Menu {
  return Menu.buildFromTemplate([
    { label: mt('tray.agenda'), click: () => showPanel('agenda') },
    { label: mt('tray.openMain'), click: openMain },
    { label: mt('tray.quit'), click: () => app.quit() }
  ])
}

function closePanel(): void {
  const previous = panel
  panel = null
  panelView = null
  previous?.destroy()
}

function showPanel(view: 'agenda' | 'menu', bounds: Rectangle | undefined = trayInstance?.getBounds()): void {
  const toggle = panelView === view
  closePanel()
  if (toggle) return

  const cursor = screen.getCursorScreenPoint()
  const anchor = bounds && bounds.width > 0 && bounds.height > 0
    ? { x: bounds.x + bounds.width / 2, y: bounds.y, height: bounds.height }
    : { ...cursor, height: 0 }
  const work = screen.getDisplayNearestPoint({ x: Math.round(anchor.x), y: anchor.y }).workArea
  const width = Math.min(work.width, view === 'agenda' ? 332 : 180)
  const height = Math.min(work.height, view === 'agenda' ? 530 : 130)
  const x = Math.min(work.x + work.width - width, Math.max(work.x, Math.round(anchor.x - width / 2)))
  const above = anchor.y - height - 6
  const y = Math.min(work.y + work.height - height, above >= work.y ? above : anchor.y + anchor.height + 6)

  const window = new BrowserWindow({
    x, y: Math.max(work.y, y), width, height, show: false,
    title: mt(view === 'agenda' ? 'tray.agenda' : 'tray.menu'),
    frame: false, skipTaskbar: true, alwaysOnTop: true, resizable: false,
    minimizable: false, maximizable: false, fullscreenable: false,
    backgroundColor: windowBackground(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true
    }
  })
  panel = window
  panelView = view
  lockDownContents(window.webContents)
  window.once('ready-to-show', () => {
    if (panel === window) window.show()
  })
  let blurTimer: ReturnType<typeof setTimeout> | undefined
  window.on('blur', () => {
    if (panel !== window) return
    if (process.platform !== 'win32') {
      closePanel()
      return
    }
    // Windows can blur the panel before delivering the tray click that closes it.
    clearTimeout(blurTimer)
    blurTimer = setTimeout(() => {
      if (panel === window) closePanel()
    }, WINDOWS_TRAY_BLUR_DELAY_MS)
  })
  window.on('focus', () => clearTimeout(blurTimer))
  window.once('closed', () => {
    clearTimeout(blurTimer)
    if (panel === window) {
      panel = null
      panelView = null
    }
  })
  const devServer = devServerUrl()
  const load = devServer
    ? window.loadURL(new URL(`?tray=${view}`, devServer).href)
    : window.loadFile(join(__dirname, '../renderer/index.html'), { query: { tray: view } })
  void load.catch(() => {
    if (panel === window) closePanel()
  })
}

export function hasTray(): boolean {
  return Boolean(trayInstance && !trayInstance.isDestroyed())
}

export function refreshTrayMenu(): void {
  if (hasTray() && process.platform !== 'win32') trayInstance?.setContextMenu(buildMenu())
}

export function setupTray(showMainWindow: () => void): Tray {
  openMain = showMainWindow
  if (trayInstance && !trayInstance.isDestroyed()) return trayInstance

  loadMainLocaleFromDb()
  trayInstance = new Tray(nativeImage.createFromPath(process.platform === 'win32' ? APP_ICON_ICO : APP_ICON_PNG))
  trayInstance.setToolTip(APP_NAME)
  refreshTrayMenu()
  trayInstance.on('click', (_event, bounds) => showPanel('agenda', bounds))
  if (process.platform === 'win32') {
    // Windows reports a quick second click as a double-click event.
    trayInstance.on('double-click', () => {
      if (panelView === 'agenda') closePanel()
    })
    trayInstance.on('right-click', (_event, bounds) => showPanel('menu', bounds))
  }
  ipcMain.removeHandler(IPC_CHANNELS.TRAY.ACTION)
  ipcMain.handle(IPC_CHANNELS.TRAY.ACTION, (event, action: unknown) => {
    if (event.sender !== panel?.webContents) throw new Error('Invalid tray window')
    if (action === 'agenda') showPanel('agenda')
    else if (action === 'calendar') {
      closePanel()
      openMain()
    } else if (action === 'quit') app.quit()
    else if (action === 'dismiss') closePanel()
  })
  return trayInstance
}
