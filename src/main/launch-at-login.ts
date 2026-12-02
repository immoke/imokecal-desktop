import { app } from 'electron'
import { getPortableFolder } from './portable-folder'

/** Passed by the login entry to start in the tray. */
export const START_HIDDEN_ARG = '--hidden'

export function applyLaunchAtLogin(enabled: boolean): void {
  if (process.platform !== 'win32' || !app.isPackaged || getPortableFolder()) return
  try {
    app.setLoginItemSettings({ openAtLogin: enabled, args: [START_HIDDEN_ARG] })
  } catch {
    // Retain the setting and retry when the app next launches.
  }
}
