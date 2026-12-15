import { test, expect } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp, newProfile } from './app'
import { CHINA_CALENDAR_URL, CHINA_OIL_CALENDAR_URL } from '../src/shared/holiday-calendars'

// What a new user does in the first five minutes: gets welcomed, makes an
// event by clicking the grid, opens it, right-clicks it.

test('the default view starts at Month and survives a restart after changing it', async () => {
  const profile = newProfile()
  let running: Awaited<ReturnType<typeof launchApp>> | undefined
  try {
    running = await launchApp({ profile, useDefaultView: true })
    const { page } = running
    await expect(page.getByRole('button', { name: 'Month', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('dialog', { name: 'Settings' }).getByRole('button', { name: 'Calendar', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Month view', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: 'Year view', exact: true }).click()
    await expect.poll(() => page.evaluate(() => window.imokecal.settings.get('defaultView'))).toBe('year')
    await running.close()
    running = undefined

    running = await launchApp({ profile, useDefaultView: true })
    await expect(running.page.getByRole('button', { name: 'Year', exact: true })).toBeVisible()
  } finally {
    await running?.close()
    rmSync(profile, { recursive: true, force: true })
  }
})

test('repeated launches reuse a single full calendar window during and after startup', async () => {
  const running = await launchApp({ relaunchDuringStartup: true, observeTray: process.platform === 'win32' })
  try {
    const { app } = running
    const firstWindow = await app.browserWindow(running.page)
    const id = await firstWindow.evaluate((window) => window.id)
    const mainWindows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
      .filter((window) => !window.webContents.getURL().includes('?tray='))
      .map((window) => window.id))
    expect(await mainWindows()).toEqual([id])

    await firstWindow.evaluate((window) => window.minimize())
    await app.evaluate(({ app }) => {
      for (let i = 0; i < 3; i++) app.emit('second-instance', {} as Electron.Event, [process.execPath], process.cwd(), {})
    })
    await expect.poll(() => firstWindow.evaluate((window) => window.isMinimized())).toBe(false)
    expect(await mainWindows()).toEqual([id])

    if (process.platform === 'win32') {
      const opening = app.waitForEvent('window')
      await app.evaluate(() => {
        const tray = (globalThis as typeof globalThis & { imokecalTestTray: import('electron').Tray }).imokecalTestTray
        tray.emit('click', {}, { x: 120, y: 650, width: 16, height: 16 })
      })
      const agenda = await opening
      await agenda.waitForURL(/\?tray=agenda$/)
      const trayWindow = await app.browserWindow(agenda)
      await expect.poll(() => trayWindow.evaluate((window) => window.isVisible())).toBe(true)
      expect(await firstWindow.evaluate((window) => window.isVisible() && !window.isMinimized())).toBe(true)
      expect(await mainWindows()).toEqual([id])
    }
    expect(running.errors).toEqual([])
  } finally {
    await running.close()
  }
})

test('a fresh profile opens on the welcome, which can be finished without an account', async () => {
  const running = await launchApp({ welcome: true })
  try {
    const { page } = running
    await page.getByRole('button', { name: 'English', exact: true }).click()
    const welcome = page.getByRole('dialog', { name: 'Welcome to imokecal-desktop' })
    await expect(welcome).toBeVisible()
    await welcome.getByRole('button', { name: 'Next', exact: true }).click()
    await expect(welcome.getByText('A few basics')).toBeVisible()
    await welcome.getByRole('button', { name: 'Next', exact: true }).click()
    await welcome.getByRole('button', { name: 'Not now' }).click()
    await expect(welcome).toBeHidden()
    expect(await page.evaluate(() => window.imokecal.settings.get('welcomeDone'))).toBe(true)
    expect(running.errors).toEqual([])
  } finally {
    await running.close()
  }
})

test('settings group account management and actions under their matching sections', async () => {
  const running = await launchApp()
  try {
    const { page } = running
    const settings = page.getByRole('dialog', { name: 'Settings' })
    const enter = (name: string) => settings.getByRole('button', { name, exact: true }).click()
    const back = () => enter('Back')
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await expect(settings.locator('header + div button')).toHaveText([
      'General', 'Calendar', 'Tasks', 'Network', 'Backup and restore', /Calendar screenshot.*Ctrl\+P/,
      'Show log file', 'Online update', 'Copyright'
    ])
    await running.app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async (windowOrOptions, options) => {
        Object.assign(globalThis, { updateNotice: (options ?? windowOrOptions as Electron.MessageBoxOptions).message })
        return { response: 0, checkboxChecked: false }
      }
    })
    await enter('Online update')
    await expect.poll(() => running.app.evaluate(() =>
      (globalThis as { updateNotice?: string }).updateNotice
    )).toBe('Online updates run in the Windows portable build.')
    await enter('General')
    await expect(settings.getByText('Language', { exact: true })).toBeVisible()
    await expect(settings.getByRole('button', { name: 'Check for updates at startup' })).toBeVisible()
    await expect(settings.getByText(/imokecal\.imoke\.(net|org)|Online update|Check now/)).toHaveCount(0)
    const appearance = settings.getByRole('heading', { name: 'Appearance' })
    await expect(appearance).toBeVisible()
    expect(await appearance.evaluate((heading) => heading.closest('section')?.previousElementSibling === null)).toBe(true)
    await expect(settings.getByRole('spinbutton', { name: /sync interval/ })).toHaveCount(0)
    await enter('Keyboard shortcuts')
    const shortcuts = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
    await expect(shortcuts).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(settings.getByRole('heading', { name: 'General' })).toBeVisible()
    await back()

    await enter('Calendar')
    await expect(settings.getByRole('heading', { name: 'Calendar view' })).toBeVisible()
    await expect(settings.getByRole('button', { name: 'Import .ics file…' })).toBeVisible()
    await enter('Calendar accounts')
    await page.getByRole('dialog', { name: 'Calendar accounts' }).getByRole('button', { name: 'Close' }).click()
    await expect(settings.getByRole('heading', { name: 'Calendar', exact: true })).toBeVisible()
    await back()

    await enter('Tasks')
    await expect(settings.getByRole('heading', { name: 'Task view' })).toBeVisible()
    await enter('Task servers')
    await page.getByRole('dialog', { name: 'Add task server' }).getByRole('button', { name: 'Close' }).click()
    await expect(settings.getByRole('heading', { name: 'Tasks', exact: true })).toBeVisible()
    await back()

    await enter('Backup and restore')
    await expect(settings.getByText('Back up automatically')).toBeVisible()
    await expect(settings.getByRole('button', { name: 'Back up database…' })).toBeVisible()
    await enter('Restore from backup…')
    await expect(settings.getByRole('button', { name: 'Cancel' })).toBeVisible()
    await back()

    await enter('Copyright')
    await expect(settings.getByText(/Windows desktop calendar maintained by immoke/)).toBeVisible()
    await expect(settings.getByText(/Original project by/)).toHaveCount(0)
    await expect(settings.getByText(/Third-party notices are in/)).toHaveCount(0)
    await running.app.evaluate(({ shell }) => {
      shell.openExternal = async (url: string) => {
        ;(globalThis as { openedProjectHomepage?: string }).openedProjectHomepage = url
      }
    })
    const project = settings.getByRole('link', { name: 'iMoke Calendar project website' })
    const homepage = 'https://imokecal.imoke.org/'
    await expect(settings.getByRole('link')).toHaveText(['iMoke Calendar project website', 'GitHub repository'])
    await expect(project).toHaveAttribute('href', homepage)
    await expect(settings.getByRole('link', { name: 'GitHub repository' }))
      .toHaveAttribute('href', 'https://github.com/immoke/imokecal-desktop')
    await project.click()
    await expect.poll(() => running.app.evaluate(() =>
      (globalThis as { openedProjectHomepage?: string }).openedProjectHomepage
    )).toBe(homepage)
    await settings.getByText('MIT License', { exact: true }).click()
    await expect(settings.getByText('Copyright (c) 2026 Xernnn', { exact: false })).toBeVisible()
    expect(running.errors).toEqual([])
  } finally {
    await running.close()
  }
})

test('Chinese and oil price calendars can be enabled independently as built-in calendars', async () => {
  const running = await launchApp({ welcome: true })
  try {
    const { page, app } = running
    await app.evaluate((_electron, urls) => {
      const realFetch = globalThis.fetch
      const feeds = new Map([[urls.china, 'China Calendar fixture'], [urls.oil, 'China Oil Price fixture']])
      globalThis.fetch = (input, init) => {
        const title = typeof input === 'string' ? feeds.get(input) : undefined
        if (!title) return realFetch(input, init)
        return Promise.resolve(new Response([
          'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//imokecal//Built-in calendar test//EN',
          'BEGIN:VEVENT', 'UID:' + title, 'DTSTAMP:20261001T000000Z',
          'DTSTART;VALUE=DATE:20261001', 'SUMMARY:' + title, 'END:VEVENT', 'END:VCALENDAR', ''
        ].join('\r\n'), { headers: { 'Content-Type': 'text/plain' } }))
      }
    }, { china: CHINA_CALENDAR_URL, oil: CHINA_OIL_CALENDAR_URL })
    await page.getByRole('button', { name: 'English', exact: true }).click()
    const welcome = page.getByRole('dialog', { name: 'Welcome to imokecal-desktop' })
    await expect(welcome).toBeVisible()
    await welcome.getByRole('button', { name: 'Next', exact: true }).click()
    const setupOption = welcome.getByRole('button', { name: 'China Calendar (online)', exact: true })
    await setupOption.click()
    await expect(setupOption).toHaveAttribute('aria-pressed', 'true')
    const oilSetup = welcome.getByRole('button', { name: 'China Oil Price Adjustment Calendar', exact: true })
    await expect(oilSetup).toHaveAttribute('aria-pressed', 'false')
    await oilSetup.click()
    await expect(oilSetup).toHaveAttribute('aria-pressed', 'true')
    expect(await page.evaluate(async (url) => {
      await Promise.all([window.imokecal.holidays.subscribe('china'), window.imokecal.holidays.subscribe('china')])
      return (await window.imokecal.calendars.list()).filter((calendar) => calendar.subscriptionUrl === url).length
    }, CHINA_CALENDAR_URL)).toBe(1)
    await welcome.getByRole('button', { name: 'Next', exact: true }).click()
    await welcome.getByRole('button', { name: 'Not now' }).click()
    await expect(welcome).toBeHidden()
    const sidebar = page.getByRole('region', { name: 'Calendars', exact: true })
    const holidayGroup = sidebar.getByRole('button', { name: 'Built-in calendars', exact: true })
    const chinaCalendar = sidebar.getByText('中国日历', { exact: true })
    await expect(chinaCalendar).toBeVisible()
    await expect(sidebar.getByText('中国油价调整日历', { exact: true })).toBeVisible()
    await holidayGroup.click()
    await expect(chinaCalendar).toBeHidden()
    await holidayGroup.click()
    await expect(chinaCalendar).toBeVisible()
    await sidebar.getByRole('button', { name: 'New calendar', exact: true }).click()
    await page.getByRole('dialog', { name: 'New calendar' }).getByRole('button', { name: 'Add account', exact: true }).click()
    await page.getByRole('dialog', { name: 'Add account' }).getByRole('button', { name: 'Built-in calendars', exact: true }).click()
    const manageOption = page.getByRole('button', { name: 'China Calendar (online)', exact: true })
    const oilManage = page.getByRole('button', { name: 'China Oil Price Adjustment Calendar', exact: true })
    await expect(oilManage).toHaveAttribute('aria-pressed', 'true')
    await oilManage.click()
    await expect(oilManage).toHaveAttribute('aria-pressed', 'false')
    await expect(manageOption).toHaveAttribute('aria-pressed', 'true')
    expect(await page.evaluate(async () => (await window.imokecal.events.search('China Oil Price fixture')).length)).toBe(0)
    await oilManage.click()
    await expect(oilManage).toHaveAttribute('aria-pressed', 'true')
    expect(await page.evaluate(async (url) => {
      const calendars = await window.imokecal.calendars.list()
      return calendars.filter((calendar) => calendar.subscriptionUrl === url && calendar.isReadOnly).length
    }, CHINA_OIL_CALENDAR_URL)).toBe(1)
    expect(await page.evaluate(async () => (await window.imokecal.events.search('China Oil Price fixture')).length)).toBe(1)
    await expect(manageOption).toHaveAttribute('aria-pressed', 'true')
    await manageOption.click()
    await expect(manageOption).toHaveAttribute('aria-pressed', 'false')
    await manageOption.click()
    await expect(manageOption).toHaveAttribute('aria-pressed', 'true')
    expect(await page.evaluate(async () => (await window.imokecal.events.search('China Calendar fixture')).length)).toBe(1)
    expect(running.errors).toEqual([])
  } finally {
    await running.close()
  }
})

test('new events remember the last calendar after saving and reloading', async () => {
  const running = await launchApp()
  try {
    const { page } = running
    const calendar = await page.evaluate(() =>
      window.imokecal.calendars.create({ name: 'Planning', color: '#3085D6' })
    )
    await page.reload()
    const create = page.getByRole('button', { name: 'Create', exact: true })
    const editor = page.getByRole('dialog', { name: 'New event' })
    const calendarPicker = editor.locator('div.group', { has: page.getByText('Calendar', { exact: true }) })
      .locator('button[aria-haspopup="listbox"]')
    await create.click()
    await calendarPicker.click()
    await page.getByRole('button', { name: 'Planning', exact: true })
      .and(page.locator('button:not([tabindex="-1"])')).click()
    await editor.getByPlaceholder('Event title…').fill('Plan the next release')
    await page.keyboard.press('Control+Enter')
    await expect(editor).toBeHidden()
    expect(await page.evaluate(() => window.imokecal.settings.get('lastCreatedEventCalendarId'))).toBe(calendar.id)

    await page.reload()
    await create.click()
    await expect(calendarPicker).toHaveText('Planning')
  } finally {
    await running.close()
  }
})

test('a click on the grid or an event opens the editor; right-click duplicates', async () => {
  const running = await launchApp()
  try {
    const { page, app } = running
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('#mini'))?.setSize(1280, 820)
    })
    // The editor's time list has its own step, apart from the drag step.
    await page.evaluate(async () => {
      await window.imokecal.settings.set('dragSnapMinutes', 15)
      await window.imokecal.settings.set('timePickerStepMinutes', 30)
    })
    await page.reload()

    await expect(page.getByRole('button', { name: 'Today', exact: true })).toHaveCount(0)
    // The editor is always a side panel; with no spot on the grid to keep in
    // sight (the Create button) it comes in from the right.
    await page.getByRole('button', { name: 'Create' }).click()
    await expect(page.locator('.gc-slide-right')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByPlaceholder('Event title…')).toBeHidden()

    // Month view: a click on a day opens the full editor straight away.
    await page.keyboard.press('m')
    const day = page.locator('[data-day][data-all-day-slot]').nth(17)
    await day.click({ position: { x: 60, y: 70 } })
    const title = page.getByPlaceholder('Event title…')
    await expect(title).toBeVisible()
    await title.fill('Pick up the cake')

    await page.locator('div.group', { hasText: 'Start' }).first().getByRole('textbox').click()
    await expect(page.getByRole('button', { name: '09:30', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '09:15', exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: '09:30', exact: true }).click()

    await page.keyboard.press('Control+Enter')
    const pill = page.locator('[data-occurrence-id]', { hasText: 'Pick up the cake' })
    await expect(pill).toBeVisible()

    // A click on the event opens it in the editor too, docked to the side.
    await pill.click()
    await expect(page.getByPlaceholder('Event title…')).toHaveValue('Pick up the cake')
    await expect(page.locator('.gc-slide-left, .gc-slide-right')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(page.getByPlaceholder('Event title…')).toBeHidden()

    // Right-click: edit, duplicate or delete; colour stays in the editor.
    await pill.click({ button: 'right' })
    const menu = page.getByRole('menu')
    await expect(menu.getByRole('menuitem', { name: 'Edit' })).toBeVisible()
    await expect(menu.getByRole('menuitemradio')).toHaveCount(0)
    await menu.getByRole('menuitem', { name: 'Duplicate' }).click()
    await expect(page.getByPlaceholder('Event title…')).toHaveValue('Pick up the cake')
    await expect(page.getByRole('dialog', { name: 'New event' })).toBeVisible()
    await expect.poll(() => page.evaluate(async () => (await window.imokecal.events.search('cake')).length)).toBe(1)
    await page.keyboard.press('Escape')
    await expect(title).toBeHidden()
    await expect.poll(() => page.evaluate(async () => (await window.imokecal.events.search('cake')).length)).toBe(1)
    await pill.click({ button: 'right' })
    await menu.getByRole('menuitem', { name: 'Duplicate' }).click()
    await expect(title).toHaveValue('Pick up the cake')
    await page.keyboard.press('Control+Enter')
    await expect
      .poll(() => page.evaluate(async () => (await window.imokecal.events.search('cake')).length))
      .toBe(2)
    expect(running.errors).toEqual([])
  } finally {
    await running.close()
  }
})

test('closing the window leaves imokecal running in the tray', async () => {
  const running = await launchApp()
  try {
    const { app } = running
    let exited = false
    app.process().on('exit', () => {
      exited = true
    })
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows().find((w) => !w.webContents.getURL().includes('#mini'))?.close()
    })
    await new Promise((resolve) => setTimeout(resolve, 1500))
    const trayUp = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length === 0)
    expect(trayUp).toBe(true)
    expect(exited).toBe(false)
  } finally {
    await running.close()
  }
})

test('List view opens on today, however many events the previous view had loaded', async () => {
  const running = await launchApp()
  try {
    const { page } = running
    // A daily series fills every day either side of today, which is what used
    // to throw the list weeks off: it first drew the week view's events, then
    // its own range, and corrected the scroll by the whole change in height.
    await page.evaluate(async () => {
      const today = new Date()
      const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 2, 1, 2, 15))
      await window.imokecal.events.create({
        calendarId: 'calendar-local-default',
        title: 'Standup',
        dtStartUtc: start.toISOString(),
        dtEndUtc: new Date(start.getTime() + 15 * 60_000).toISOString(),
        tzid: 'Asia/Bangkok',
        rrule: 'FREQ=DAILY'
      })
    })
    await page.reload()
    // Week view settled with its own events, as a user would have it, then
    // List - and time for the list's own range and the past it asks for to
    // arrive, which is when the scroll used to run off.
    await expect(page.locator('[data-occurrence-id]').first()).toBeVisible()
    await page.waitForTimeout(1000)
    await page.keyboard.press('l')
    await page.waitForTimeout(2500)
    await expect(page.locator('[data-today-group]')).toBeInViewport()
  } finally {
    await running.close()
  }
})

test('an .ics file opened with imokecal is imported after the welcome', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'imokecal-ics-'))
  const file = join(dir, 'invite.ics')
  writeFileSync(
    file,
    'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:open-1\r\nDTSTART:20261024T020000Z\r\n' +
      'DTEND:20261024T030000Z\r\nSUMMARY:From a file\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n'
  )
  const running = await launchApp({ welcome: true, args: [file] })
  try {
    const { page } = running
    await page.getByRole('button', { name: 'English', exact: true }).click()
    const welcome = page.getByRole('dialog', { name: 'Welcome to imokecal-desktop' })
    await expect(welcome).toBeVisible()
    // Not both at once: the import waits for the welcome.
    await expect(page.getByText('invite.ics')).toBeHidden()
    await welcome.getByRole('button', { name: 'Next', exact: true }).click()
    await welcome.getByRole('button', { name: 'Next', exact: true }).click()
    await welcome.getByRole('button', { name: 'Not now' }).click()

    await expect(page.getByText('invite.ics')).toBeVisible()
    await page.getByRole('button', { name: 'Import', exact: true }).click()
    await expect
      .poll(() => page.evaluate(async () => (await window.imokecal.events.search('From a file')).length))
      .toBe(1)
  } finally {
    await running.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the default time zone applies to a new event and to an event without a zone', async () => {
  const running = await launchApp()
  try {
    const { page } = running
    // Google's export writes one-off events as bare UTC times; these read back
    // with the zone 'UTC'.
    await page.evaluate(async () => {
      await window.imokecal.settings.set('defaultTimeZone', 'Australia/Sydney')
      for (const [title, start] of [
        ['December appointment', '2024-12-15T06:30:00.000Z'],
        ['July appointment', '2026-07-07T00:00:00.000Z']
      ]) {
        await window.imokecal.events.create({
          calendarId: 'calendar-local-default',
          title,
          dtStartUtc: start,
          dtEndUtc: new Date(Date.parse(start) + 3600_000).toISOString(),
          tzid: 'UTC'
        })
      }
    })
    await page.reload()
    await expect(page.getByText('Calendars', { exact: true }).first()).toBeVisible()

    await page.getByRole('banner').getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('dialog', { name: 'Settings' })
    await expect(settings.getByText('Theme', { exact: true })).toHaveCount(0)
    await settings.getByRole('button', { name: 'General', exact: true }).click()
    const sidebarToggle = settings.getByRole('button', { name: 'Show sidebar' })
    await sidebarToggle.click()
    await expect(page.getByRole('complementary')).toHaveCount(0)
    await sidebarToggle.click()
    await expect(page.getByRole('complementary')).toBeVisible()
    await settings.getByRole('button', { name: 'Back', exact: true }).click()
    await settings.getByRole('button', { name: 'Calendar', exact: true }).click()
    await expect(settings.getByText('Default time zone', { exact: true })).toBeVisible()
    await expect(settings.getByText('Where you were', { exact: true })).toHaveCount(0)
    await settings.getByRole('button', { name: 'Close' }).click()

    const open = async (title: string): Promise<void> => {
      await page.keyboard.press('Control+k')
      await page.getByPlaceholder('Search (Ctrl+K)').fill(title)
      await page.getByText(title).last().click()
      await expect(page.getByPlaceholder('Event title…')).toHaveValue(title)
    }
    const startRow = page.locator('div.group', { hasText: 'Start' }).first()
    const zoneRow = page.locator('div.group', { hasText: 'Time zone' }).first()

    await open('December appointment')
    await expect(zoneRow).toContainText('Australia/Sydney')
    await expect(startRow.getByRole('textbox')).toHaveValue('17:30')
    await page.keyboard.press('Escape')
    await expect(page.getByPlaceholder('Event title…')).toBeHidden()

    // 00:00Z on 7 July is 10:00 in Sydney (AEST, UTC+10).
    await open('July appointment')
    await expect(zoneRow).toContainText('Australia/Sydney')
    await expect(startRow.getByRole('textbox')).toHaveValue('10:00')
    await page.keyboard.press('Escape')
    await page.getByRole('banner').getByRole('button', { name: 'Create', exact: true }).click()
    await expect(zoneRow).toContainText('Australia/Sydney')
    await expect(startRow.getByRole('textbox')).toHaveValue('09:00')
    await page.keyboard.press('Escape')
    expect(running.errors).toEqual([])
  } finally {
    await running.close()
  }
})
