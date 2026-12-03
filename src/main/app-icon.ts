import { PRODUCT_NAME } from '@shared/app-identity'
import { app, type BrowserWindow } from 'electron'
import appIconPng from '../../resources/icon.png?asset&asarUnpack'
import appIconIco from '../../resources/icon.ico?asset&asarUnpack'

/**
 * The app icon on disk, for the tray and the window. Unpacked from the asar
 * archive (electron-builder.yml `asarUnpack`) so the OS-facing APIs that take
 * a file path - the tray on Windows, a window's icon on Linux - can read it.
 */
export const APP_ICON_PNG = appIconPng
export const APP_ICON_ICO = appIconIco
export const APP_NAME = PRODUCT_NAME
export const WINDOWS_APP_ID = 'app.imoke.calendar'
export const WINDOW_ICON = process.platform === 'win32' ? APP_ICON_ICO : APP_ICON_PNG

/** Portable builds have no installer shortcut supplying the taskbar properties. */
export function setWindowsTaskbarIdentity(window: BrowserWindow): void {
  if (process.platform !== 'win32' || !app.isPackaged) return
  const exe = app.getPath('exe')
  window.setAppDetails({
    appId: WINDOWS_APP_ID,
    appIconPath: exe,
    appIconIndex: 0,
    relaunchCommand: `"${exe}"`,
    relaunchDisplayName: APP_NAME
  })
}
