import { app, Menu, nativeImage, Tray } from 'electron'
import { APP_ICON_ICO, APP_ICON_PNG, APP_NAME } from './app-icon'
import { mt, loadMainLocaleFromDb } from './i18n-main'

let trayInstance: Tray | null = null
let openMain: () => void = () => {}

function buildMenu(): Menu {
  return Menu.buildFromTemplate([
    { label: mt('tray.openMain'), click: openMain },
    { type: 'separator' },
    { label: mt('tray.quit'), click: () => app.quit() }
  ])
}

export function hasTray(): boolean {
  return Boolean(trayInstance && !trayInstance.isDestroyed())
}

export function refreshTrayMenu(): void {
  if (hasTray()) trayInstance?.setContextMenu(buildMenu())
}

export function setupTray(showMainWindow: () => void): Tray {
  openMain = showMainWindow
  if (trayInstance && !trayInstance.isDestroyed()) return trayInstance

  loadMainLocaleFromDb()
  trayInstance = new Tray(nativeImage.createFromPath(process.platform === 'win32' ? APP_ICON_ICO : APP_ICON_PNG))
  trayInstance.setToolTip(APP_NAME)
  trayInstance.setContextMenu(buildMenu())
  trayInstance.on('click', () => openMain())
  return trayInstance
}
