import { test, expect, type Page } from '@playwright/test'
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp, type RunningApp } from './app'

/** Events on this machine's clock: a timed one and an all-day one, both today. Any other day can fall
 *  outside the week or month on screen (tomorrow is next week on the last day of the week). */
async function addEvents(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const now = new Date()
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 10, 0)
    await window.imokecal.events.create({
      calendarId: 'calendar-local-default',
      title: 'Quarterly review',
      location: 'Room 4',
      dtStartUtc: start.toISOString(),
      dtEndUtc: new Date(start.getTime() + 90 * 60_000).toISOString(),
      tzid: 'Asia/Bangkok'
    })
    const pad = (n: number) => String(n).padStart(2, '0')
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const date = `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`
    await window.imokecal.events.create({
      calendarId: 'calendar-local-default',
      title: 'Company holiday',
      dtStartUtc: `${date}T00:00:00.000Z`,
      dtEndUtc: `${date}T00:00:00.000Z`,
      allDay: true
    })
  })
}

/** Answer the next save dialog with `file`, as if the user had picked it. */
async function answerSaveDialog(running: RunningApp, file: string): Promise<void> {
  await running.app.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: file })) as typeof dialog.showSaveDialog
  }, file)
}

function checkPng(file: string): void {
  const data = readFileSync(file)
  expect(data.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
  const width = data.readUInt32BE(16)
  const height = data.readUInt32BE(20)
  expect(width).toBeGreaterThan(200)
  expect(width / height).toBeCloseTo(297 / 209, 1)
  expect(data.length).toBeGreaterThan(2000)
}

test('Ctrl+P saves the week and the month as landscape PNGs', async () => {
  const running = await launchApp()
  const dir = mkdtempSync(join(tmpdir(), 'imoke-screenshot-'))
  try {
    const { page } = running
    await addEvents(page)
    await page.evaluate(() => window.imokecal.settings.set('theme', 'dark'))
    await page.reload()
    await expect(page.locator('[data-hour-height]').first()).toBeVisible()

    await page.keyboard.press('Control+p')
    const dialog = page.getByRole('dialog', { name: 'Calendar screenshot' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Week' })).toHaveAttribute('aria-pressed', 'true')

    // The sheet: the timed event in the hours, the all-day one across the top.
    const host = page.locator('.gc-sheet-sheet')
    await expect(host.locator('.gc-sheet-block', { hasText: 'Quarterly review' })).toHaveCount(1)
    await expect(host.locator('.gc-sheet-bar', { hasText: 'Company holiday' })).toHaveCount(1)
    await expect(host.locator('.gc-sheet-block')).toContainText('10:00–11:30')
    // Paper stays white in the dark theme.
    expect(await host.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
      'rgb(255, 255, 255)'
    )

    const week = join(dir, 'week.png')
    await answerSaveDialog(running, week)
    await dialog.getByRole('button', { name: 'Save PNG' }).click()
    await expect(page.getByText('Screenshot saved')).toBeVisible()
    await expect(dialog).toBeHidden()
    checkPng(week)

    // The month, from the menu this time.
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('button', { name: /Calendar screenshot/ }).click()
    await dialog.getByRole('button', { name: 'Month' }).click()
    await expect(host.locator('.gc-sheet-monthgrid')).toHaveCount(1)
    expect([28, 35, 42]).toContain(await host.locator('.gc-sheet-cell').count())
    await expect(host.locator('.gc-sheet-line', { hasText: 'Quarterly review' })).toHaveCount(1)
    await expect(host.locator('.gc-sheet-pill', { hasText: 'Company holiday' })).toHaveCount(1)
    const month = join(dir, 'month.png')
    await answerSaveDialog(running, month)
    await dialog.getByRole('button', { name: 'Save PNG' }).click()
    await expect(dialog).toBeHidden()
    checkPng(month)

    // To look at them: SCREENSHOT_OUT=<folder> keeps a copy.
    if (process.env.SCREENSHOT_OUT) {
      copyFileSync(week, join(process.env.SCREENSHOT_OUT, 'week.png'))
      copyFileSync(month, join(process.env.SCREENSHOT_OUT, 'month.png'))
    }
    expect(running.errors).toEqual([])
  } finally {
    await running.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Escape closes the screenshot dialog, and a cancelled save leaves it open', async () => {
  const running = await launchApp()
  try {
    const { page } = running
    await expect(page.locator('[data-hour-height]').first()).toBeVisible()
    await page.keyboard.press('Control+p')
    const dialog = page.getByRole('dialog', { name: 'Calendar screenshot' })
    await expect(dialog).toBeVisible()

    await running.app.evaluate(({ dialog }) => {
      dialog.showSaveDialog = (async () => ({ canceled: true, filePath: '' })) as typeof dialog.showSaveDialog
    })
    await dialog.getByRole('button', { name: 'Save PNG' }).click()
    await expect(dialog.getByRole('button', { name: 'Save PNG' })).toBeEnabled()
    await expect(dialog).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    // The calendar has its keys back.
    await page.keyboard.press('m')
    await expect(page.locator('[data-hour-height]')).toHaveCount(0)
    expect(running.errors).toEqual([])
  } finally {
    await running.close()
  }
})
