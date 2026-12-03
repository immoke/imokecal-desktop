import { app, BrowserWindow, dialog, ipcMain, shell, type Rectangle, type WebContents } from 'electron'
import { writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { IPC_CHANNELS, type ScreenshotBounds, type ScreenshotResult } from '@shared/ipc-contract'

let lastSaved: string | null = null

function pngFileName(suggested: unknown): string {
  const raw = typeof suggested === 'string' ? suggested : ''
  const clean = [...raw].filter((char) => char.charCodeAt(0) >= 32).join('')
    .replace(/\.png$/i, '')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
  return (clean || 'imokecal-desktop') + '.png'
}

function captureBounds(bounds: unknown, viewport: Rectangle, zoom: number): Rectangle {
  if (!bounds || typeof bounds !== 'object') throw new Error('Missing calendar screenshot bounds')
  const { x, y, width, height } = bounds as Partial<ScreenshotBounds>
  if (typeof x !== 'number' || typeof y !== 'number' || typeof width !== 'number' || typeof height !== 'number'
    || ![x, y, width, height].every(Number.isFinite) || width < 1 || height < 1) {
    throw new Error('Invalid calendar screenshot bounds')
  }
  const left = Math.ceil(x * zoom)
  const top = Math.ceil(y * zoom)
  const right = Math.floor((x + width) * zoom)
  const bottom = Math.floor((y + height) * zoom)
  if (left < 0 || top < 0 || right > viewport.width || bottom > viewport.height || right <= left || bottom <= top) {
    throw new Error('Calendar screenshot is outside the visible window')
  }
  return { x: left, y: top, width: right - left, height: bottom - top }
}

async function saveScreenshot(sender: WebContents, suggested: unknown, bounds: unknown): Promise<ScreenshotResult> {
  const window = BrowserWindow.fromWebContents(sender)
  if (!window || !window.isVisible()) throw new Error('Calendar window is not visible')
  // Capture before the system Save dialog can cover the preview.
  const image = await sender.capturePage(captureBounds(bounds, window.getContentBounds(), sender.getZoomFactor()))
  if (image.isEmpty()) throw new Error('Calendar screenshot is empty')
  const result = await dialog.showSaveDialog(window, {
    defaultPath: join(app.getPath('documents'), pngFileName(suggested)),
    filters: [{ name: 'PNG', extensions: ['png'] }]
  })
  if (result.canceled || !result.filePath) return { saved: false }
  const filePath = /\.png$/i.test(result.filePath) ? result.filePath : result.filePath + '.png'
  await writeFile(filePath, image.toPNG())
  lastSaved = filePath
  return { saved: true, fileName: basename(filePath) }
}

export function registerScreenshotIpcHandlers(): void {
  const channel = IPC_CHANNELS.SCREENSHOT
  ipcMain.removeHandler(channel.SAVE)
  ipcMain.removeHandler(channel.SHOW_SAVED)
  ipcMain.handle(channel.SAVE, (event, suggested: unknown, bounds: unknown) => saveScreenshot(event.sender, suggested, bounds))
  ipcMain.handle(channel.SHOW_SAVED, () => {
    if (!lastSaved) return false
    shell.showItemInFolder(lastSaved)
    return true
  })
}
