import { expect, test, type Locator } from '@playwright/test'
import { launchApp } from './app'

async function paste(field: Locator, text: string) {
  await field.focus()
  await field.evaluate((element, value) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', value)
    element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
  }, text)
}

test('pastes either end of an event and overwrites time digits at the caret', async () => {
  const running = await launchApp()
  try {
    const { page } = running
    await page.evaluate(() => window.imokecal.settings.set('dateFormat', 'yyyy/MM/dd'))
    await page.reload()
    await page.getByRole('button', { name: 'Create', exact: true }).click()
    const startDate = page.getByRole('button', { name: /^Start date/ })
    const endDate = page.getByRole('button', { name: /^End date/ })
    const startTime = page.getByRole('textbox', { name: 'Start time' })
    const endTime = page.getByRole('textbox', { name: 'End time' })

    await paste(startDate, '12/4/2026 9:00')
    await expect(startDate).toHaveAccessibleName('Start date 2026/12/04')
    await expect(startTime).toHaveValue('09:00')
    await paste(endDate, '2026年12月5日 16:00')
    await expect(endDate).toHaveAccessibleName('End date 2026/12/05')
    await expect(endTime).toHaveValue('16:00')
    await endTime.focus()
    await endTime.evaluate((input: HTMLInputElement) => input.setSelectionRange(1, 1))
    await endTime.press('7')
    await expect(endTime).toHaveValue('17:00')
    await endTime.press('Tab')

    await paste(endDate, '2026-12-06')
    await expect(endDate).toHaveAccessibleName('End date 2026/12/06')
    await expect(endTime).toHaveValue('17:00')
    await expect(startDate).toHaveAccessibleName('Start date 2026/12/04')
    await expect(startTime).toHaveValue('09:00')
    expect(running.errors).toEqual([])
  } finally {
    await running.close()
  }
})
