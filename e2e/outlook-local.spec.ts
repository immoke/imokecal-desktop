import { test, expect } from '@playwright/test'
import { launchApp } from './app'

test('can choose a signed-in Outlook profile from Microsoft 365 without entering an OAuth client', async () => {
  const running = await launchApp()
  try {
    await running.app.evaluate(({ ipcMain }) => {
      const list = 'imokecal:subscriptions:list-outlook'
      const add = 'imokecal:subscriptions:add-outlook'
      ipcMain.removeHandler(list)
      ipcMain.handle(list, () => [
        { id: 'AABB', email: 'first@example.test', name: 'First' },
        { id: 'CCDD', email: 'second@example.test', name: 'Second' }
      ])
      ipcMain.removeHandler(add)
      ipcMain.handle(add, (_event, id) => {
        if (id !== 'CCDD') throw new Error('Wrong profile selection')
        return { id: 'fixture-calendar', isReadOnly: true }
      })
    })

    const { page } = running
    await page.getByRole('complementary').getByRole('button', { name: 'New calendar', exact: true }).click()
    await page.getByRole('dialog', { name: 'New calendar' }).getByRole('button', { name: 'Add account', exact: true }).click()
    await page.getByRole('button', { name: 'Microsoft 365 / Outlook', exact: true }).click()
    const outlook = page.getByRole('dialog', { name: 'Microsoft 365 / Outlook' })
    const local = outlook.getByRole('region', { name: 'Use classic Outlook on this PC' })
    await expect(local).toContainText('Read-only')
    await local.getByRole('button', { name: 'Find local calendars' }).click()
    await local.getByRole('combobox').selectOption({ label: 'second@example.test' })
    await local.getByRole('button', { name: 'Add calendar' }).click()
    await expect(outlook).toBeHidden()
    expect(running.errors).toEqual([])
  } finally {
    await running.close()
  }
})
