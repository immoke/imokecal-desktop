import { test, expect } from '@playwright/test'
import { launchApp } from './app'

test('a new event keeps date and time words in its title', async () => {
  const running = await launchApp()
  try {
    const { page } = running
    await page.getByRole('button', { name: 'Create' }).click()
    const title = page.getByPlaceholder('Event title…')
    await expect(title).toBeVisible()
    const start = page.locator('div.group', { hasText: 'Start' }).first().getByRole('textbox')
    const originalTime = await start.inputValue()
    await title.fill('Lunch tomorrow at 12:30')
    await expect(start).toHaveValue(originalTime)
    await title.press('Control+Enter')
    await expect(title).toBeHidden()
    await expect.poll(() => page.evaluate(async () =>
      (await window.imokecal.events.search('Lunch tomorrow at 12:30')).some((event) => event.title === 'Lunch tomorrow at 12:30')
    )).toBe(true)
    expect(running.errors).toEqual([])
  } finally {
    await running.close()
  }
})
