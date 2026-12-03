import { expect, test } from '@playwright/test'
import { launchApp } from './app'

test('uses the renamed default files in the native dialogs', async () => {
  const running = await launchApp()
  try {
    await running.app.evaluate(({ dialog }) => {
      const state = globalThis as typeof globalThis & { dialogDefaults: string[] }
      state.dialogDefaults = []
      const save: typeof dialog.showSaveDialog = async (...args: unknown[]) => {
        state.dialogDefaults.push((args.at(-1) as Electron.SaveDialogOptions).defaultPath ?? '')
        return { canceled: true, filePath: '' }
      }
      const open: typeof dialog.showOpenDialog = async (...args: unknown[]) => {
        state.dialogDefaults.push((args.at(-1) as Electron.OpenDialogOptions).defaultPath ?? '')
        return { canceled: true, filePaths: [] }
      }
      dialog.showSaveDialog = save
      dialog.showOpenDialog = open
    })

    await running.page.evaluate(async () => {
      await window.imokecal.app.backupDatabase()
      await window.imokecal.ics.exportIcs('calendar-local-default')
      await window.imokecal.app.restoreDatabase()
    })
    const paths = await running.app.evaluate(() =>
      (globalThis as typeof globalThis & { dialogDefaults: string[] }).dialogDefaults
    )
    expect(paths).toHaveLength(3)
    expect(paths[0]).toMatch(/imokecal-desktop-backup-.*\.sqlite$/)
    expect(paths[1]).toMatch(/imokecal-desktop\.ics$/)
    expect(paths[2]).toMatch(/imokecal-desktop\.sqlite$/)
  } finally {
    await running.close()
  }
})
