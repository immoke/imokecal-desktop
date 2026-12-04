import { PRODUCT_NAME } from '@shared/app-identity'
import { app, shell, type BrowserWindow } from 'electron'
import { existsSync, mkdirSync, unlinkSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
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

function isPortablePreview(): boolean {
  return app.isPackaged && existsSync(join(dirname(app.getPath('exe')), 'portable-preview.flag'))
}

/** Match the Windows shell identity. Source runs must never claim the portable app's ID. */
export function setWindowsProcessIdentity(): void {
  if (process.platform !== 'win32') return
  const suffix = isPortablePreview() ? '.preview' : app.isPackaged ? '' : '.dev'
  app.setAppUserModelId(WINDOWS_APP_ID + suffix)
}

/** The portable ZIP has no installer to register its Start menu entry. */
export function registerWindowsShortcut(): void {
  if (process.platform !== 'win32' || !app.isPackaged || isPortablePreview()) return
  const exe = app.getPath('exe')
  const programs = join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs')
  const shortcut = join(programs, APP_NAME + '.lnk')
  mkdirSync(programs, { recursive: true })

  let current: ReturnType<typeof shell.readShortcutLink> | undefined
  try {
    current = shell.readShortcutLink(shortcut)
  } catch {
    // The shortcut may be missing or unreadable after moving the application.
  }
  if (current?.target !== exe || current.icon !== exe || current.iconIndex !== 0 || current.appUserModelId !== WINDOWS_APP_ID) {
    const saved = shell.writeShortcutLink(shortcut, {
      target: exe,
      cwd: dirname(exe),
      icon: exe,
      iconIndex: 0,
      appUserModelId: WINDOWS_APP_ID
    })
    if (!saved) throw new Error('Could not write the Windows Start menu shortcut')
  }

  // Older source runs let Windows register Electron under the portable app's ID.
  // An unrelated Electron shortcut must not be removed.
  const legacy = join(programs, 'Electron.lnk')
  if (existsSync(legacy)) {
    const details = shell.readShortcutLink(legacy)
    if (details.appUserModelId === WINDOWS_APP_ID && basename(details.target).toLowerCase() === 'electron.exe') {
      unlinkSync(legacy)
    }
  }
}

export function setWindowsTaskbarIdentity(window: BrowserWindow): void {
  if (process.platform !== 'win32' || !app.isPackaged) return
  const exe = app.getPath('exe')
  const preview = isPortablePreview()
  window.setAppDetails({
    appId: preview ? WINDOWS_APP_ID + '.preview' : WINDOWS_APP_ID,
    appIconPath: exe,
    appIconIndex: 0,
    relaunchCommand: `"${exe}"`,
    relaunchDisplayName: preview ? APP_NAME + ' Preview' : APP_NAME
  })
}
