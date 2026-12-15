import { createServer, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { expect, test, type Page } from '@playwright/test'
import { DateTime } from 'luxon'
import { launchApp } from './app'

const home = '/caldav.php/task-test/'
const list = `${home}home_todo/`
const href = `${list}sample.ics`
const recurringHref = `${list}weekly.ics`
const custom = `${home}team/`
const otherHome = '/other-server/caldav.php/task-test/'
const otherList = `${otherHome}home_todo/`
const calendarHome = '/calendar-server/dav/'
const categoryId = '/task-test/team/'
const newCategory = 'Team "计划" + 1'
const renamedCategory = 'Project "清单"'
const categoryFlags = [
  'is_hidden_in_cal', 'is_hidden_in_list',
  'notify_alarm_by_browser', 'notify_alarm_by_mail',
  'notify_evt_by_browser', 'notify_evt_by_mail',
  'notify_import_cal_by_browser', 'notify_import_cal_by_mail'
]
const auth = `Basic ${Buffer.from('task-test:fixture-only').toString('base64')}`
const initial = [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//imokecal//Local fixture//EN',
  'BEGIN:VTODO', 'UID:test-task', 'DTSTAMP:20220901T100000Z', 'DUE;VALUE=DATE:20220901',
  'SUMMARY:Existing NAS task', 'DESCRIPTION:Keep other fields', 'X-NAS-TEST:value',
  'STATUS:NEEDS-ACTION', 'PERCENT-COMPLETE:0', 'PERCENT_COMPLETE:0',
  'END:VTODO', 'END:VCALENDAR', ''
].join('\r\n')
const recurring = [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//imokecal//Local fixture//EN',
  'BEGIN:VTODO', 'UID:weekly-task', 'DTSTAMP:20261129T000000Z',
  'SUMMARY:Weekly task', 'DTSTART;VALUE=DATE:20270113', 'DUE;VALUE=DATE:20270114',
  'RRULE:FREQ=WEEKLY', 'STATUS:NEEDS-ACTION', 'X-NAS-TEST:value',
  'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER;VALUE=DATE-TIME:20270114T010000Z',
  'DESCRIPTION:Keep this alarm', 'END:VALARM', 'END:VTODO',
  'BEGIN:VTODO', 'UID:weekly-task', 'DTSTAMP:20261129T000000Z',
  'RECURRENCE-ID;VALUE=DATE:20270120', 'DTSTART;VALUE=DATE:20270120', 'DUE;VALUE=DATE:20270122',
  'SUMMARY:Moved occurrence', 'END:VTODO', 'END:VCALENDAR', ''
].join('\r\n')

function xml(response: ServerResponse, body = '') {
  response.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' })
  response.end(`<D:multistatus xmlns:D="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav" xmlns:I="http://apple.com/ns/ical/">${body}</D:multistatus>`)
}

function collection(url: string, name: string, component: string, color = '#4477AA') {
  return `<D:response><D:href>${url}</D:href><D:propstat><D:prop>
    <D:resourcetype><D:collection/><C:calendar/></D:resourcetype>
    <D:displayname>${name}</D:displayname>
    <I:calendar-color>${color}</I:calendar-color>
    <C:supported-calendar-component-set><C:comp name="${component}"/></C:supported-calendar-component-set>
    <D:current-user-privilege-set><D:privilege><D:write/></D:privilege></D:current-user-privilege-set>
    </D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`
}

function resource(url: string, etag: string, body: string) {
  return `<D:response><D:href>${url}</D:href><D:propstat><D:prop><D:getetag>${etag}</D:getetag>
    <C:calendar-data><![CDATA[${body}]]></C:calendar-data></D:prop><D:status>HTTP/1.1 200 OK</D:status>
    </D:propstat></D:response>`
}

async function addTaskServer(page: Page, name: string, address: string) {
  await page.getByRole('button', { name: 'Add task server', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Add task server' })
  await dialog.getByLabel('Display name').fill(name)
  await dialog.getByLabel('Synology address').fill(address)
  await dialog.getByLabel('Username').fill('task-test')
  await dialog.getByLabel('Password').fill('fixture-only')
  await dialog.getByRole('button', { name: 'Save server' }).click()
  await expect(dialog).toHaveCount(0)
}

async function showOtherOpenTasks(page: Page) {
  const summary = page.locator('summary', { hasText: /^Other open tasks \d+$/ })
  await expect(summary).toBeVisible()
  if (!(await summary.evaluate((element) => (element.parentElement as HTMLDetailsElement).open))) await summary.click()
}

async function showCategories(page: Page) {
  const categories = page.getByRole('button', { name: 'Categories', exact: true })
  if (await categories.getAttribute('aria-pressed') !== 'true') await categories.click()
}

async function listenForReuseTest(name: string, taskBodies?: string[]) {
  const requests = { events: 0, tasks: 0 }
  const createdCalendars: { name: string; color: string; href: string }[] = []
  const calendarChanges: { name: string; color: string; id: string }[] = []
  const deletedCalendars: string[] = []
  const synologyId = (href: string) => href.replace(/^\/caldav\.php/, '')
  const server = createServer(async (request, response) => {
    if (request.method === 'POST' && request.url === '/webapi/entry.cgi') {
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(Buffer.from(chunk))
      const params = new URLSearchParams(Buffer.concat(chunks).toString())
      const api = params.get('api')
      const method = params.get('method')
      const authenticated = params.get('_sid') === 'fixture-session' && request.headers['x-syno-token'] === 'fixture-token'
      let payload: object
      if (api === 'SYNO.API.Auth' && method === 'login' && params.get('account') === 'task-test' &&
        params.get('passwd') === 'fixture-only') {
        payload = { success: true, data: { sid: 'fixture-session', synotoken: 'fixture-token' } }
      } else if (authenticated && api === 'SYNO.API.Auth' && method === 'logout') {
        payload = { success: true }
      } else if (authenticated && api === 'SYNO.Cal.Cal' && method === 'create' && params.get('version') === '5' &&
        params.get('cal_type') === '"event"' && categoryFlags.every((flag) => ['true', 'false'].includes(params.get(flag) ?? ''))) {
        const name = JSON.parse(params.get('cal_displayname') ?? 'null')
        const color = JSON.parse(params.get('cal_color') ?? 'null')
        createdCalendars.push({ name, color, href: `${home}created-${createdCalendars.length + 1}/` })
        payload = { success: true }
      } else if (authenticated && api === 'SYNO.Cal.Cal' && method === 'list' && params.get('cal_type') === '"all"') {
        const items = [{ name: `${name} calendar`, color: '#4477AA', href: `${home}calendar/` }, ...createdCalendars]
        const eventCalendars = items.map((item, index) => ({
          cal_type: 'event', cal_id: synologyId(item.href), original_cal_id: synologyId(item.href),
          cal_displayname: item.name, cal_color: item.color, cal_description: 'Fixture description',
          cal_privilege: 'RW', default_calendar: index === 0, notify_alarm_by_browser: false
        }))
        payload = { success: true, data: { list: [...eventCalendars, {
          cal_type: 'todo', cal_id: synologyId(list), original_cal_id: synologyId(list),
          cal_privilege: 'RW', default_calendar: true
        }] } }
      } else if (authenticated && api === 'SYNO.Cal.Cal' && method === 'set') {
        const val = (key: string) => JSON.parse(params.get(key) ?? 'null')
        const id = val('cal_id')
        const calendar = createdCalendars.find((item) => synologyId(item.href) === id)
        if (!calendar || val('original_cal_id') !== id || val('cal_type') !== 'event' ||
          val('cal_description') !== 'Fixture description' || val('notify_alarm_by_browser') !== false) {
          payload = { success: false, error: { code: 9009 } }
        } else {
          calendar.name = val('cal_displayname')
          calendar.color = val('cal_color')
          calendarChanges.push({ id, name: calendar.name, color: calendar.color })
          payload = { success: true }
        }
      } else if (authenticated && api === 'SYNO.Cal.Cal' && method === 'delete') {
        const calId = JSON.parse(params.get('cal_id') ?? 'null')
        const index = createdCalendars.findIndex((calendar) => synologyId(calendar.href) === calId)
        if (index < 0) payload = { success: false, error: { code: 9007 } }
        else {
          deletedCalendars.push(calId)
          createdCalendars.splice(index, 1)
          payload = { success: true }
        }
      } else {
        payload = { success: false, error: { code: 9009 } }
      }
      response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(payload))
      return
    }
    if (request.headers.authorization !== auth) {
      response.writeHead(401).end()
      return
    }
    if (request.method === 'PROPFIND') {
      xml(response, collection(list, `${name} inbox`, 'VTODO') + collection(`${home}calendar/`, `${name} calendar`, 'VEVENT') +
        createdCalendars.map((cal) => collection(cal.href, cal.name, 'VEVENT', cal.color)).join(''))
    } else if (request.method === 'REPORT') {
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(Buffer.from(chunk))
      const taskQuery = Buffer.concat(chunks).toString().includes('name="VTODO"')
      if (taskQuery) requests.tasks++
      else requests.events++
      const bodies = taskBodies ?? [initial.replace('Existing NAS task', `${name} task`)]
      xml(response, taskQuery ? bodies.map((body, i) => resource(i === 0 ? href : `${list}fixture-${i}.ics`, '"reuse-fixture"', body)).join('') : '')
    } else response.writeHead(405).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing mock server address')
  return {
    url: `http://127.0.0.1:${address.port}${home}`,
    requests,
    createdCalendars,
    calendarChanges,
    deletedCalendars,
    close: () => new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

test('unifies the task agenda and manages local and Synology calendars from the sidebar', async () => {
  const testInfo = test.info()
  const now = DateTime.local().setZone('Asia/Bangkok')
  function fixture(id: string, title: string, offset: number, completedAt?: string) {
    const body = initial.replace('UID:test-task', `UID:${id}`).replace('Existing NAS task', title)
      .replace('20220901\r\nSUMMARY', `${now.plus({ days: offset }).toFormat('yyyyMMdd')}\r\nSUMMARY`)
    return completedAt ? body.replace('STATUS:NEEDS-ACTION', `STATUS:COMPLETED\r\nCOMPLETED:${completedAt}`) : body
  }
  const server = await listenForReuseTest('Synology fixture', [
    fixture('today', 'Due today', 0),
    fixture('last-day', 'Due on day seven', 6),
    fixture('outside', 'Due outside one week', 7),
    fixture('done-early', 'Finished earlier', 1, '20260910T010000Z'),
    fixture('done-late', 'Finished later', 0, '20260911T010000Z')
  ])
  try {
    const running = await launchApp({ useDefaultView: true })
    try {
      const { page } = running
      const connected = await page.evaluate((url) => window.imokecal.auth.connectCalDav({
        provider: 'generic', serverUrl: url, username: 'task-test', password: 'fixture-only', name: 'Synology calendar'
      }), server.url)
      expect(connected.success, connected.message).toBe(true)
      await page.reload()
      const sidebar = page.getByRole('complementary')
      const newCalendar = sidebar.getByRole('button', { name: 'New calendar', exact: true })
      const form = page.getByRole('dialog', { name: 'New calendar', exact: true })
      await newCalendar.click()
      await form.getByLabel('Calendar name').fill('Local category')
      await expect(form.getByRole('combobox', { name: 'Create in' })).toHaveValue('account-local-primary')
      await form.getByRole('button', { name: 'Create calendar', exact: true }).click()
      await expect(sidebar.getByText('Local category', { exact: true })).toBeVisible()
      expect(server.createdCalendars).toHaveLength(0)

      await sidebar.getByRole('button', { name: 'Create calendar in Synology calendar', exact: true }).click()
      await form.getByLabel('Calendar name').fill('项目日历')
      await expect(form.getByText('Create calendar in Synology calendar', { exact: true })).toBeVisible()
      await expect(form.getByRole('combobox', { name: 'Create in' })).toHaveCount(0)
      await expect(sidebar.getByRole('region', { name: 'Calendars', exact: true }).getByText('Synology fixture inbox')).toHaveCount(0)
      await form.getByRole('button', { name: 'Create calendar', exact: true }).click()
      await expect(sidebar.getByText('项目日历', { exact: true })).toBeVisible()
      expect(server.createdCalendars).toEqual([{ name: '项目日历', color: expect.stringMatching(/^#[\da-f]{6}$/i),
        href: `${home}created-1/` }])

      const originalColor = server.createdCalendars[0].color
      await sidebar.getByRole('button', { name: '项目日历', exact: true }).click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Rename calendar', exact: true }).click()
      const rename = page.getByRole('dialog', { name: 'Rename calendar', exact: true })
      await expect(rename.getByLabel('Calendar name')).toHaveValue('项目日历')
      await rename.getByLabel('Calendar name').fill('项目日历已改名')
      await rename.getByRole('button', { name: 'Save name' }).click()
      await expect(sidebar.getByRole('button', { name: '项目日历已改名', exact: true })).toBeVisible()
      expect(server.calendarChanges.at(-1)).toEqual({ id: '/task-test/created-1/', name: '项目日历已改名', color: originalColor })

      await sidebar.getByRole('button', { name: 'More options for 项目日历已改名', exact: true }).click()
      await page.getByRole('menu').getByRole('button', { name: '#16A34A', exact: true }).click()
      await expect.poll(() => server.calendarChanges.at(-1)).toEqual({ id: '/task-test/created-1/', name: '项目日历已改名', color: '#16A34A' })
      server.createdCalendars[0].color = '#4A90E2'
      await page.evaluate(() => window.imokecal.sync.triggerNow())
      await expect.poll(() => page.evaluate(async () =>
        (await window.imokecal.calendars.list()).find((calendar) => calendar.name === '项目日历已改名')?.color.toUpperCase()))
        .toBe('#4A90E2')

      const deleteDialog = page.getByRole('dialog', { name: 'Delete calendar', exact: true })
      async function askDelete(name: string) {
        await sidebar.getByRole('button', { name: `More options for ${name}`, exact: true }).click()
        await page.getByRole('menuitem', { name: 'Delete calendar', exact: true }).click()
        await expect(deleteDialog).toBeVisible()
      }

      await askDelete('Local category')
      await deleteDialog.getByRole('button', { name: 'Delete calendar', exact: true }).click()
      await expect(sidebar.getByText('Local category', { exact: true })).toHaveCount(0)

      await askDelete('项目日历已改名')
      await expect(deleteDialog.getByText(/all its events from Synology/)).toBeVisible()
      await deleteDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
      expect(server.deletedCalendars).toEqual([])
      await askDelete('项目日历已改名')
      await deleteDialog.getByRole('button', { name: 'Delete calendar', exact: true }).click()
      await expect(deleteDialog).toHaveCount(0)
      await expect(sidebar.getByText('项目日历已改名', { exact: true })).toHaveCount(0)
      expect(server.createdCalendars).toEqual([])
      expect(server.deletedCalendars).toEqual(['/task-test/created-1/'])

      await askDelete('Synology fixture calendar')
      await deleteDialog.getByRole('button', { name: 'Delete calendar', exact: true }).click()
      await expect(page.getByText('The default Synology calendar cannot be deleted.', { exact: true })).toBeVisible()
      await deleteDialog.getByRole('button', { name: 'Cancel', exact: true }).click()
      expect(server.deletedCalendars).toHaveLength(1)

      await sidebar.getByRole('button', { name: 'Add task server', exact: true }).click()
      const taskServer = page.getByRole('dialog', { name: 'Add task server', exact: true })
      await taskServer.getByRole('button', { name: 'Use for Tasks', exact: true }).click()
      await expect(taskServer).toBeHidden()
      await showCategories(page)
      await expect(sidebar.getByRole('button', { name: 'Synology fixture inbox', exact: true })).toBeVisible()
      await expect(sidebar.getByLabel('Sort tasks')).toHaveCount(0)
      await sidebar.getByRole('button', { name: /^To do / }).click()
      const upcoming = sidebar.getByRole('list', { name: 'Next 7 days', exact: true })
      await expect(upcoming.getByRole('checkbox')).toHaveCount(2)
      await expect(upcoming.getByRole('checkbox').first()).toHaveAttribute('aria-label', 'Due today')
      await expect(sidebar.getByRole('checkbox', { name: 'Due outside one week' })).toBeHidden()
      await expect(sidebar.getByRole('checkbox', { name: 'Finished later' })).toBeHidden()
      await sidebar.getByLabel('Sort tasks').selectOption('descending')
      const tabsPosition = await sidebar.getByRole('button', { name: 'Completed 2', exact: true }).boundingBox()
      const sortPosition = await sidebar.getByLabel('Sort tasks').boundingBox()
      expect(tabsPosition && sortPosition && sortPosition.y >= tabsPosition.y + tabsPosition.height).toBe(true)
      await expect(upcoming.getByRole('checkbox').first()).toHaveAttribute('aria-label', 'Due on day seven')
      await page.screenshot({ path: testInfo.outputPath('unified-task-sidebar.png') })
      await sidebar.getByRole('button', { name: 'Completed 2', exact: true }).click()
      await expect(upcoming).toBeHidden()
      const completed = sidebar.getByRole('list', { name: 'Completed', exact: true })
      await expect(completed.getByRole('checkbox').first()).toHaveAttribute('aria-label', 'Finished later')
      await sidebar.getByLabel('Sort tasks').selectOption('ascending')
      await expect(completed.getByRole('checkbox').first()).toHaveAttribute('aria-label', 'Finished earlier')
      await sidebar.getByRole('button', { name: 'To do 2', exact: true }).click()
      await expect(completed).toBeHidden()
      await expect(upcoming.getByRole('checkbox').first()).toHaveAttribute('aria-label', 'Due on day seven')
      expect(running.errors).toEqual([])
    } finally {
      await running.close()
    }
  } finally {
    await server.close()
  }
})

test('reuses saved Synology connections in either workspace on confirmation', async () => {
  const calendarServer = await listenForReuseTest('Calendar source')
  const taskServer = await listenForReuseTest('Task source')
  try {
    const running = await launchApp()
    const { page } = running
    try {
      const taskServerButton = page.getByRole('button', { name: 'Task servers', exact: true })
      const addTaskDialog = page.getByRole('dialog', { name: 'Add task server' })
      const fromCalendar = page.getByRole('region', { name: 'Reuse a saved Synology calendar connection' })
      await taskServerButton.click()
      await expect(addTaskDialog).toBeVisible()
      await expect(fromCalendar).toHaveCount(0)
      await addTaskDialog.getByRole('button', { name: 'Close', exact: true }).click()

      const calendar = await page.evaluate(async (url) => window.imokecal.auth.connectCalDav({
        provider: 'generic', serverUrl: url, username: 'task-test', password: 'fixture-only', name: 'Calendar first'
      }), calendarServer.url)
      expect(calendar.success, calendar.message).toBe(true)
      await page.reload()
      await expect(page.getByText('Calendar source calendar', { exact: true })).toBeVisible()
      await expect(page.getByRole('banner').getByRole('button', { name: 'Calendar', exact: true })).toHaveCount(0)

      await expect(fromCalendar).toHaveCount(0)
      expect(calendarServer.requests.tasks).toBe(0)
      const candidates = await page.evaluate(() => window.imokecal.connections.listReusable('tasks'))
      expect(candidates).toHaveLength(1)
      expect(Object.keys(candidates[0]).sort()).toEqual(['host', 'id', 'name', 'username'])
      await page.getByRole('button', { name: 'Add task server', exact: true }).click()
      await expect(addTaskDialog.locator(fromCalendar).getByText(/Calendar first · task-test@/)).toBeVisible()
      await addTaskDialog.getByRole('button', { name: 'Use for Tasks' }).click()
      await expect(addTaskDialog).toBeHidden()
      await showOtherOpenTasks(page)
      await expect(page.getByRole('checkbox', { name: 'Calendar source task' })).toBeVisible()
      await expect(fromCalendar).toHaveCount(0)
      expect(calendarServer.requests.tasks).toBeGreaterThan(0)
      expect(await page.evaluate(() => window.imokecal.tasks.servers())).toHaveLength(1)
      const converted = await page.evaluate((sourceId) => window.imokecal.connections.reuse('tasks', sourceId), candidates[0].id)
      expect((await page.evaluate(() => window.imokecal.tasks.servers())).map((server) => server.id)).toEqual([converted])

      await page.getByRole('button', { name: 'Task servers', exact: true }).click()
      await addTaskServer(page, 'Tasks first', taskServer.url)
      await showOtherOpenTasks(page)
      await expect(page.getByRole('checkbox', { name: 'Task source task' })).toBeVisible()
      expect(taskServer.requests.events).toBe(0)
      const fromTasks = page.getByRole('region', { name: 'Reuse a saved Synology task connection' })
      await expect(fromTasks.getByText(/Tasks first · task-test@/)).toBeVisible()
      expect(taskServer.requests.events).toBe(0)
      await fromTasks.getByRole('button', { name: 'Use for Calendar' }).click()
      await expect(page.getByText('Task source calendar', { exact: true })).toBeVisible()
      await expect(fromTasks).toHaveCount(0)
      expect(taskServer.requests.events).toBeGreaterThan(0)

      await page.getByRole('button', { name: 'Task servers', exact: true }).click()
      await page.getByRole('button', { name: 'Remove server Calendar first', exact: true }).click()
      await page.getByRole('button', { name: 'Remove task server', exact: true }).click()
      await expect(page.getByRole('dialog', { name: 'Remove task server' })).toBeHidden()
      await expect(fromCalendar).toHaveCount(0)
      await expect(page.getByText('Calendar source calendar', { exact: true })).toBeVisible()
      await taskServerButton.click()
      await expect(fromCalendar).toHaveCount(0)
      await page.getByRole('dialog', { name: 'Task servers' }).getByRole('button', { name: 'Add task server' }).click()
      await expect(addTaskDialog.getByRole('button', { name: 'Use for Tasks' })).toBeVisible()
      expect(running.errors).toEqual([])
    } finally {
      await running.close()
    }
  } finally {
    await Promise.all([calendarServer.close(), taskServer.close()])
  }
})

test('calendar servers store separate foreground and background intervals', async () => {
  const first = await listenForReuseTest('First schedule')
  const second = await listenForReuseTest('Second schedule')
  try {
    const running = await launchApp()
    const { page } = running
    try {
      for (const [name, { url }] of [['First schedule', first], ['Second schedule', second]] as const) {
        const result = await page.evaluate(({ url, name }) => window.imokecal.auth.connectCalDav({
          provider: 'generic', serverUrl: url, username: 'task-test', password: 'fixture-only', name
        }), { url, name })
        expect(result.success, result.message).toBe(true)
      }
      await page.reload()
      const settings = page.getByRole('dialog', { name: 'Settings' })
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      await settings.getByRole('button', { name: 'Calendar', exact: true }).click()
      await settings.getByRole('button', { name: 'Calendar accounts', exact: true }).click()
      const accounts = page.getByRole('dialog', { name: 'Calendar accounts' })
      const details = page.getByRole('dialog', { name: 'Account', exact: true })
      const foreground = details.getByRole('spinbutton', { name: 'Foreground sync interval (minutes)' })
      const background = details.getByRole('spinbutton', { name: 'Background sync interval (minutes)' })
      const open = (name: string) => accounts.getByRole('button', { name: new RegExp(`^${name}`) }).click()
      await open('First schedule')
      await expect(foreground).toHaveValue('1')
      await expect(background).toHaveValue('5')
      await background.fill('0')
      await background.press('Enter')
      await expect(background).toHaveValue('5')
      await foreground.fill('2')
      await foreground.press('Enter')
      await background.fill('15')
      await background.press('Enter')
      await expect.poll(() => page.evaluate(async () => {
        const account = (await window.imokecal.auth.listAccounts()).find(({ name }) => name === 'First schedule')
        return [account?.calendarForegroundSyncIntervalMinutes, account?.calendarBackgroundSyncIntervalMinutes]
      })).toEqual([2, 15])
      await details.getByRole('button', { name: 'Back' }).click()
      await open('Second schedule')
      await expect(foreground).toHaveValue('1')
      await expect(background).toHaveValue('5')
      await details.getByRole('button', { name: 'Back' }).click()
      await open('First schedule')
      await expect(foreground).toHaveValue('2')
      await expect(background).toHaveValue('15')
      expect(running.errors).toEqual([])
    } finally {
      await running.close()
    }
  } finally {
    await Promise.all([first.close(), second.close()])
  }
})

test('opens the Windows tray agenda, completes a task and syncs without opening the calendar', async ({ request: web }, testInfo) => {
  test.skip(process.platform !== 'win32', 'Windows tray interaction')
  const today = DateTime.local().setZone('Asia/Bangkok').startOf('day')
  let taskBody = initial.replace('20220901\r\nSUMMARY', `${today.toFormat('yyyyMMdd')}\r\nSUMMARY`)
  let revision = 1
  let reads = 0
  const server = createServer(async (request, response) => {
    if (request.headers.authorization !== auth) {
      response.writeHead(401).end()
      return
    }
    if (request.method === 'PROPFIND') {
      xml(response, collection(list, 'Tray fixture inbox', 'VTODO'))
    } else if (request.method === 'REPORT') {
      reads++
      xml(response, resource(href, `"${revision}"`, taskBody))
    } else if (request.method === 'GET' && request.url === href) {
      response.writeHead(200, { 'Content-Type': 'text/calendar', ETag: `"${revision}"` }).end(taskBody)
    } else if (request.method === 'PUT' && request.url === href && request.headers['if-match'] === `"${revision}"`) {
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(Buffer.from(chunk))
      taskBody = Buffer.concat(chunks).toString()
      response.writeHead(204, { ETag: `"${++revision}"` }).end()
    } else response.writeHead(412).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing tray fixture address')
  try {
    const running = await launchApp({ observeTray: true })
    try {
      const { app, page } = running
      await page.evaluate(async ({ url, date }) => {
        const api = window.imokecal
        await api.settings.set('closeToTray', true)
        await api.settings.set('locale', 'zh-CN')
        await api.tasks.saveServer({ name: 'Tray fixture', serverUrl: url, username: 'task-test', password: 'fixture-only' })
        const now = new Date(date)
        for (const [days, title] of [[0, 'Today meeting'], [6, 'Day seven review'], [7, 'Next week meeting']] as const) {
          const start = new Date(now.getTime() + days * 86_400_000)
          await api.events.create({
            calendarId: 'calendar-local-default', title, dtStartUtc: start.toISOString(),
            dtEndUtc: new Date(start.getTime() + 3_600_000).toISOString(), tzid: 'Asia/Bangkok'
          })
        }
      }, { url: `http://127.0.0.1:${address.port}${home}`, date: today.plus({ hours: 11 }).toISO()! })
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
      await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0)

      type TrayGesture = 'click' | 'double-click' | 'right-click'
      async function emitTray(types: TrayGesture[], panelLosesFocus = false) {
        return app.evaluate(({ BrowserWindow }, { types, panelLosesFocus }) => {
          const tray = (globalThis as typeof globalThis & { imokecalTestTray: import('electron').Tray }).imokecalTestTray
          if (panelLosesFocus) BrowserWindow.getAllWindows()[0].emit('blur')
          return types.map((type) => {
            tray.emit(type, {}, { x: 120, y: 650, width: 16, height: 16 })
            return BrowserWindow.getAllWindows().length
          })
        }, { types, panelLosesFocus })
      }

      async function clickTray(type: 'click' | 'right-click') {
        const opened = app.waitForEvent('window')
        await emitTray([type])
        return opened
      }

      const opened = await clickTray('click')
      await expect(opened.getByRole('heading', { name: '最近日程' })).toBeVisible()
      await emitTray(['click'], true)
      await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0)

      const agenda = await clickTray('click')
      await expect(agenda.getByRole('heading', { name: '最近日程' })).toBeVisible()
      await expect(agenda.getByText('Today meeting')).toBeVisible()
      await expect(agenda.getByText('Day seven review')).toBeVisible()
      await expect(agenda.getByText('Next week meeting')).toHaveCount(0)
      await expect.poll(() => app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().map((win) => win.webContents.getURL().split('?')[1]))).toEqual(['tray=agenda'])

      const complete = agenda.getByRole('button', { name: '标记完成 Existing NAS task' })
      await expect(complete).toBeEnabled()
      const readsBefore = reads
      await agenda.getByRole('button', { name: '立即同步' }).click()
      await expect(agenda.getByRole('status')).toHaveText('已同步')
      expect(reads).toBeGreaterThan(readsBefore)
      await agenda.screenshot({ path: testInfo.outputPath('tray-agenda.png') })
      await complete.click()
      await expect(complete).toHaveCount(0)
      const saved = await web.get(`http://127.0.0.1:${address.port}${href}`, { headers: { Authorization: auth } })
      expect(await saved.text()).toContain('STATUS:COMPLETED')
      expect(taskBody).toContain('PERCENT-COMPLETE:100')
      await agenda.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
      await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0)

      const doubleClickedCalendar = app.waitForEvent('window')
      expect(await emitTray(['click', 'double-click'])).toEqual([0, 1])
      const main = await doubleClickedCalendar
      await expect(main.getByRole('banner').getByRole('button', { name: '立即同步' })).toBeVisible()
      const readMain = () => app.evaluate(({ BrowserWindow }) => {
        const window = BrowserWindow.getAllWindows()[0]
        return { id: window.id, visible: window.isVisible(), minimized: window.isMinimized() }
      })
      await expect.poll(async () => (await readMain()).visible).toBe(true)
      const { id } = await readMain()
      await main.evaluate(() => window.imokecal.settings.set('closeToTray', false))
      expect(await emitTray(['click', 'double-click'])).toEqual([1, 1])
      await expect.poll(readMain).toEqual({ id, visible: false, minimized: false })
      expect(await emitTray(['click', 'double-click'])).toEqual([1, 1])
      await expect.poll(readMain).toEqual({ id, visible: true, minimized: false })
      await main.evaluate(() => window.imokecal.settings.set('closeToTray', true))
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize())
      await expect.poll(async () => (await readMain()).minimized).toBe(true)
      expect(await emitTray(['click', 'double-click'])).toEqual([1, 1])
      await expect.poll(readMain).toEqual({ id, visible: true, minimized: false })
      const besideMain = await clickTray('click')
      await expect(besideMain.getByRole('heading', { name: '最近日程' })).toBeVisible()
      expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(2)
      await besideMain.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
      await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
      await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0)

      const menu = await clickTray('right-click')
      const items = menu.getByRole('menuitem')
      await expect(items).toHaveText(['最近日程', '查看日历', '退出'])
      await expect(items.first()).toHaveCSS('font-weight', '700')
      const nextAgenda = app.waitForEvent('window')
      await items.first().click()
      const openedAgenda = await nextAgenda
      const reopenedCalendar = app.waitForEvent('window')
      await openedAgenda.getByRole('button', { name: '查看完整日历' }).click()
      await expect((await reopenedCalendar).getByRole('banner').getByRole('button', { name: '立即同步' })).toBeVisible()
      await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
    } finally {
      await running.close()
    }
  } finally {
    await new Promise<void>((done) => server.close(() => done()))
  }
})

test('reads an existing task and confirms complete and reopen through CalDAV', async ({ request: web }, testInfo) => {
  let ics = initial
  let revision = 1
  let writes = 0
  let seriesIcs = recurring
  let seriesRevision = 1
  let taskRequests = 0
  let otherTaskRequests = 0
  let wrongWorkspaceRequests = 0
  const newTasks = new Map<string, { body: string; etag: string }>()
  let taskRevision = 0
  let loseCreateReply = true
  let refuseNextMoveRemoval = false
  let nativeTaskMoves = 0
  const saveTask = (path: string, body: string) => {
    const etag = `"task-${++taskRevision}"`
    newTasks.set(path, { body, etag })
    return etag
  }
  let category: { cal_displayname: string; cal_color: string } | null = null
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = []
    for await (const chunk of request) chunks.push(Buffer.from(chunk))
    const body = Buffer.concat(chunks).toString()
    const etag = `"${revision}"`
    const path = request.url ?? ''
    if (path === '/webapi/entry.cgi' && request.method === 'POST') {
      const params = new URLSearchParams(body)
      const method = params.get('method')
      const reply = (data?: unknown) => {
        response.writeHead(200, { 'Content-Type': 'application/json' })
        response.end(JSON.stringify({ success: true, data }))
      }
      const invalidParameters = () => {
        response.writeHead(200, { 'Content-Type': 'application/json' })
        response.end(JSON.stringify({ success: false, error: { code: 9009 } }))
      }
      const jsonString = (key: string): string | undefined => {
        try {
          const value: unknown = JSON.parse(params.get(key) ?? 'null')
          return typeof value === 'string' ? value : undefined
        } catch {
          return undefined
        }
      }
      if (params.get('api') === 'SYNO.API.Auth' && method === 'login' &&
        params.get('account') === 'task-test' && params.get('passwd') === 'fixture-only') {
        reply({ sid: 'fixture-session', synotoken: 'fixture-token' })
        return
      }
      if (params.get('_sid') !== 'fixture-session' || request.headers['x-syno-token'] !== 'fixture-token') {
        response.writeHead(401).end()
        return
      }
      if (method === 'logout') { reply(); return }
      if (params.get('api') === 'SYNO.Cal.Cal') {
        if (params.get('version') !== '5') { invalidParameters(); return }
        if (method === 'list') {
          if (jsonString('cal_type') !== 'todo') { invalidParameters(); return }
          reply({ list: category ? [{
            ...category, cal_type: 'todo', cal_id: categoryId, original_cal_id: categoryId,
            cal_privilege: 'RW', cal_description: 'Keep me', notify_alarm_by_browser: false
          }] : [] })
          return
        }
        if (method === 'create' || method === 'set') {
          const name = jsonString('cal_displayname')
          const color = jsonString('cal_color')
          const description = jsonString('cal_description')
          if (jsonString('cal_type') !== 'todo' || !name || !color || !/^#[0-9A-F]{6}$/.test(color) ||
              !categoryFlags.every((flag) => ['true', 'false'].includes(params.get(flag) ?? '')) ||
              (method === 'create' && description !== '') ||
              (method === 'set' && (description !== 'Keep me' || jsonString('cal_id') !== categoryId ||
                jsonString('original_cal_id') !== categoryId || params.get('notify_alarm_by_browser') !== 'false'))) {
            invalidParameters()
            return
          }
          category = { cal_displayname: name, cal_color: color }
          reply(category)
          return
        }
        if (method === 'delete') {
          if (jsonString('cal_id') !== categoryId) { invalidParameters(); return }
          category = null
          for (const path of newTasks.keys()) {
            if (path.startsWith(custom)) newTasks.delete(path)
          }
          reply()
          return
        }
      }
      response.writeHead(400).end()
      return
    }
    if (request.headers.authorization !== auth) {
      response.writeHead(401).end()
      return
    }
    if (path === calendarHome.slice(0, -1) || path.startsWith(calendarHome)) {
      if (request.method === 'PROPFIND') xml(response, collection(`${calendarHome}calendar/`, 'Calendar only', 'VEVENT'))
      else {
        if (body.includes('name="VTODO"')) wrongWorkspaceRequests++
        xml(response)
      }
      return
    }
    if (path === otherHome.slice(0, -1) || path.startsWith(otherHome)) {
      if (request.method === 'PROPFIND') xml(response,
        collection(otherList, 'Other inbox', 'VTODO') + collection(`${otherHome}calendar/`, 'Other calendar', 'VEVENT'))
      else if (request.method === 'REPORT' && body.includes('name="VTODO"')) {
        otherTaskRequests++
        xml(response, resource(`${otherList}other.ics`, '"other"', initial.replace('Existing NAS task', 'Other server task')
          .replace('DUE;VALUE=DATE:20220901', 'DUE:20220901T150000Z')))
      } else {
        if (body.includes('name="VEVENT"')) wrongWorkspaceRequests++
        xml(response)
      }
      return
    }
    if (request.method === 'PROPFIND') {
      xml(response, collection(list, 'Inbox test', 'VTODO') + collection(`${home}calendar/`, 'Calendar', 'VEVENT') +
        (category ? collection(custom, category.cal_displayname, 'VTODO', category.cal_color) : ''))
      return
    }
    if (request.method === 'REPORT') {
      if (body.includes('name="VTODO"')) {
        taskRequests++
        if (path !== list && !(path === custom && category)) {
          response.writeHead(404).end()
          return
        }
        const added = Array.from(newTasks).filter(([name]) => name.startsWith(path))
          .map(([name, data]) => resource(name, data.etag, data.body)).join('')
        xml(response, (path === list
          ? resource(href, etag, ics) + resource(recurringHref, `"recurring-${seriesRevision}"`, seriesIcs) : '') + added)
      } else {
        if (body.includes('name="VEVENT"')) wrongWorkspaceRequests++
        xml(response)
      }
      return
    }
    if (path.endsWith('.ics') && path !== href && path !== recurringHref &&
      (path.startsWith(list) || (path.startsWith(custom) && category))) {
      const current = newTasks.get(path)
      if (request.method === 'GET' && current) {
        response.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', ETag: current.etag })
        response.end(current.body)
        return
      }
      if (request.method === 'PUT') {
        if (current && request.headers['if-match'] === current.etag) {
          response.writeHead(204, { ETag: saveTask(path, body) }).end()
          return
        }
        if (request.headers['if-none-match'] !== '*') {
          response.writeHead(428).end()
          return
        }
        if (newTasks.has(path)) { response.writeHead(412).end(); return }
        if (!body.includes('BEGIN:VTODO') || !body.includes('STATUS:NEEDS-ACTION')) {
          response.writeHead(400).end()
          return
        }
        const storedTag = saveTask(path, body)
        // The first reply fails after persisting the resource. A retry must
        // read the same task back instead of creating another one.
        if (loseCreateReply) {
          loseCreateReply = false
          response.writeHead(503).end()
        } else response.writeHead(201, { ETag: storedTag }).end()
        return
      }
      if (request.method === 'MOVE') {
        const destination = request.headers.destination && new URL(request.headers.destination)
        if (!current || request.headers['if-match'] !== current.etag || request.headers.overwrite !== 'F' ||
          !destination || destination.host !== request.headers.host || newTasks.has(destination.pathname)) {
          response.writeHead(412).end()
          return
        }
        nativeTaskMoves++
        newTasks.delete(path)
        response.writeHead(201, { ETag: saveTask(destination.pathname, current.body) }).end()
        return
      }
      if (request.method === 'DELETE') {
        if (refuseNextMoveRemoval && newTasks.size === 2 && path.startsWith(custom)) {
          refuseNextMoveRemoval = false
          response.writeHead(412).end()
          return
        }
        if (!current || request.headers['if-match'] !== current.etag) { response.writeHead(412).end(); return }
        newTasks.delete(path)
        response.writeHead(204).end()
        return
      }
    }
    if (request.method === 'GET' && request.url === href) {
      response.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', ETag: etag })
      response.end(ics)
      return
    }
    if (path === recurringHref) {
      const seriesTag = `"recurring-${seriesRevision}"`
      if (request.method === 'GET') {
        response.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', ETag: seriesTag })
        response.end(seriesIcs)
      } else if (request.method === 'PUT' && request.headers['if-match'] === seriesTag) {
        seriesIcs = body
        response.writeHead(204, { ETag: `"recurring-${++seriesRevision}"` }).end()
      } else response.writeHead(412).end()
      return
    }
    if (request.method === 'PUT' && request.url === href) {
      if (request.headers['if-match'] !== etag) {
        response.writeHead(412).end()
        return
      }
      writes++
      ics = body
      response.writeHead(204, { ETag: `"${++revision}"` }).end()
      return
    }
    response.writeHead(['MKCALENDAR', 'PROPPATCH', 'DELETE'].includes(request.method ?? '') ? 405 : 404).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing test server address')
  const origin = `http://127.0.0.1:${address.port}`

  try {
    const running = await launchApp()
    try {
      const { page } = running
      const connected = await page.evaluate(async (url) => window.imokecal?.auth.connectCalDav({
        provider: 'generic', serverUrl: url, username: 'task-test', password: 'fixture-only', name: 'Calendar test server'
      }), origin + calendarHome)
      expect(connected?.success, connected?.message).toBe(true)
      await page.reload()
      await expect(page.getByText('Calendar only', { exact: true })).toBeVisible()
      await page.getByRole('button', { name: 'Sync an account or subscription' }).click()
      await expect(page.getByRole('banner').getByRole('button', { name: 'Calendar test server' })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('button', { name: 'Add task server' })).toBeVisible()
      expect(taskRequests).toBe(0)
      await addTaskServer(page, 'NAS test', origin + home)
      await showOtherOpenTasks(page)
      const task = page.getByRole('checkbox', { name: 'Existing NAS task' })
      await expect(task).toBeEnabled()
      await expect(page.getByText(/Overdue/).first()).toBeVisible()
      await expect(page.getByRole('checkbox', { name: 'Weekly task' })).toBeDisabled()
      await expect(page.getByRole('button', { name: 'Previous month' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Collapse sidebar' })).toHaveCount(0)
      await page.screenshot({ path: testInfo.outputPath('task-view.png') })

      const recurringChanges = await page.evaluate(async () => {
        const service = window.imokecal.tasks
        const [server] = await service.servers()
        const weekly = (await service.list(server.id)).flatMap((collection) => collection.tasks)
          .find((task) => task.title === 'Weekly task')!
        const update = { title: weekly.title, dueDate: weekly.dueDate, listId: weekly.listId }
        return [
          (await service.update(server.id, weekly.id, { ...update, dueDate: '2027-01-15' })).status,
          (await service.update(server.id, weekly.id, { ...update, reminderMinutes: [0] })).status,
          (await service.setCompleted(server.id, weekly.id, true)).status,
          await service.delete(server.id, weekly.id)
        ]
      })
      expect(recurringChanges).toEqual(['readOnly', 'readOnly', 'readOnly', 'readOnly'])
      expect(seriesRevision).toBe(1)
      await page.getByRole('button', { name: 'Sync now', exact: true }).click()
      await expect(task).toBeEnabled()
      const weeklyOptions = page.getByRole('button', { name: 'Task options for Weekly task' })
      await weeklyOptions.scrollIntoViewIfNeeded()
      await weeklyOptions.click()
      await expect(page.getByRole('menuitem', { name: 'Delete task', exact: true })).toBeDisabled()
      await page.getByRole('menuitem', { name: 'Edit', exact: true }).click()
      const seriesEditor = page.getByRole('dialog', { name: 'Edit', exact: true })
      await expect(seriesEditor.getByLabel('Due date (optional)')).toHaveValue('2027-01-14')
      await expect(seriesEditor.getByLabel('Due date (optional)')).toBeDisabled()
      await expect(seriesEditor.getByRole('combobox', { name: 'Category', exact: true })).toBeDisabled()
      await expect(seriesEditor.getByText(/reminders in the original app/)).toBeVisible()
      await seriesEditor.getByLabel('Task name').fill('Edited weekly task')
      await seriesEditor.getByLabel('Task description').fill('New series notes')
      await seriesEditor.getByRole('button', { name: 'Save task' }).click()
      await expect(seriesEditor).toHaveCount(0)
      await expect(page.getByRole('checkbox', { name: 'Edited weekly task' })).toBeDisabled()
      expect(seriesRevision).toBe(2)
      const schedule = (ics: string) => ics.split(/\r?\n/).filter((line) =>
        /^(UID:|DTSTART[;:]|DUE[;:]|RRULE:|RECURRENCE-ID[;:]|TRIGGER[;:]|ACTION:|X-NAS-TEST:)/.test(line))
      expect(schedule(seriesIcs)).toEqual(schedule(recurring))
      expect(seriesIcs).toContain('SUMMARY:Moved occurrence')
      expect(seriesIcs).toContain('DESCRIPTION:Keep this alarm')
      expect(seriesIcs).toContain('DESCRIPTION:New series notes')

      await task.click()
      await expect(task).toHaveCount(0)
      await page.getByRole('button', { name: /^Completed/ }).click()
      await expect(task).toBeChecked()
      const completed = await web.get(origin + href, { headers: { Authorization: auth } }).then((res) => res.text())
      expect(completed).toContain('STATUS:COMPLETED')
      expect(completed).toContain('PERCENT-COMPLETE:100')
      expect(completed).toContain('PERCENT_COMPLETE:100')
      expect(completed).toMatch(/COMPLETED:\d{8}T\d{6}Z/)
      expect(completed).toContain('X-NAS-TEST:value')

      await page.getByRole('listitem').filter({ has: task }).dblclick()
      await expect(task).toHaveCount(0)
      await page.getByRole('button', { name: /^To do/ }).click()
      await showOtherOpenTasks(page)
      await expect(task).not.toBeChecked()
      const reopened = await web.get(origin + href, { headers: { Authorization: auth } }).then((res) => res.text())
      expect(reopened).toContain('STATUS:NEEDS-ACTION')
      expect(reopened).toContain('PERCENT-COMPLETE:0')
      expect(reopened).not.toMatch(/\r?\nCOMPLETED:/)
      expect(reopened).toContain('DESCRIPTION:Keep other fields')

      ics = ics.replace('Keep other fields', 'Changed from another client')
      revision++
      await task.click()
      await expect(page.getByRole('alert')).toContainText('changed on the server')
      expect(writes).toBe(2)
      expect(ics).toContain('Changed from another client')
      await page.getByRole('button', { name: 'Sync now', exact: true }).click()
      await expect(task).toBeEnabled()
      await expect(task).not.toBeChecked()

      await showCategories(page)
      await page.getByRole('button', { name: 'New category' }).click()
      let dialog = page.getByRole('dialog', { name: 'New category' })
      await dialog.getByLabel('Category name').fill(newCategory)
      await dialog.getByLabel('Colour').fill('#aabbcc')
      await dialog.getByRole('button', { name: 'Save category' }).click()
      await expect(page.getByRole('button', { name: newCategory, exact: true })).toBeVisible()
      expect(category).toEqual({ cal_displayname: newCategory, cal_color: '#AABBCC' })

      await page.getByRole('button', { name: `Options for ${newCategory}` }).click()
      await page.getByRole('menuitem', { name: 'Edit category' }).click()
      dialog = page.getByRole('dialog', { name: 'Edit category' })
      await dialog.getByLabel('Category name').fill(renamedCategory)
      await dialog.getByLabel('Colour').fill('#aa33cc')
      await dialog.getByRole('button', { name: 'Save category' }).click()
      await expect(page.getByRole('button', { name: renamedCategory, exact: true })).toBeVisible()
      expect(category).toEqual({ cal_displayname: renamedCategory, cal_color: '#AA33CC' })

      await page.getByRole('button', { name: renamedCategory, exact: true }).click()
      await page.getByRole('button', { name: /^Completed / }).click()
      const newTaskButton = page.getByRole('button', { name: 'New task', exact: true })
      await expect(newTaskButton).toBeEnabled()
      await newTaskButton.click()
      dialog = page.getByRole('dialog', { name: 'New task' })
      await expect(dialog.getByRole('combobox', { name: 'Category', exact: true })).toHaveValue(origin + custom)
      await expect(dialog.getByRole('button', { name: 'Save task' })).toBeDisabled()
      await expect(dialog.getByRole('button', { name: 'Add reminder' })).toBeDisabled()
      await dialog.getByLabel('Task name').fill('Review 群晖任务')
      const allDay = dialog.getByRole('checkbox', { name: 'All day', exact: true })
      await expect(allDay).toBeChecked()
      await expect(dialog.getByLabel('Due time (required)')).toHaveCount(0)
      await allDay.uncheck()
      await expect(dialog.getByLabel('Due time (required)')).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Save task' })).toBeDisabled()
      await allDay.check()
      await dialog.getByLabel('Due date (optional)').evaluate((date) => {
        const data = new DataTransfer()
        data.setData('text/plain', '2026/12/01 23:00')
        date.focus()
        date.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }))
      })
      await expect(dialog.getByLabel('Due date (optional)')).toHaveValue('2026-12-01')
      const dueTime = dialog.getByLabel('Due time (required)')
      await expect(dueTime).toHaveValue('23:00')
      await dueTime.focus()
      await dueTime.evaluate((input: HTMLInputElement) => input.setSelectionRange(1, 1))
      await dueTime.press('2')
      await expect(dueTime).toHaveValue('22:00')
      await dialog.getByLabel('Task description').fill('Keep the checklist\nConfirm the schedule')
      await dialog.getByRole('button', { name: 'Add reminder' }).click()
      await dialog.getByRole('combobox', { name: 'Reminders 1' }).selectOption('15')
      await dialog.screenshot({ path: testInfo.outputPath('task-editor-new.png') })
      await dialog.getByRole('button', { name: 'Save task' }).click()
      await expect(dialog.getByRole('alert')).toContainText('HTTP 503')
      expect(newTasks.size).toBe(1)
      await dialog.getByRole('button', { name: 'Save task' }).click()
      await expect(dialog).toHaveCount(0)
      const created = page.getByRole('checkbox', { name: 'Review 群晖任务' })
      if (await page.locator('summary', { hasText: /^Other open tasks/ }).count()) await showOtherOpenTasks(page)
      await expect(created).toBeVisible()
      await expect(created).not.toBeChecked()
      expect(newTasks.size).toBe(1)
      const originalTask = Array.from(newTasks.values())[0].body
      expect(originalTask).toContain('DUE:20261201T150000Z')
      expect(originalTask).toContain('DESCRIPTION:Keep the checklist\\nConfirm the schedule')
      expect(originalTask).toContain('TRIGGER;RELATED=END:-PT15M')

      await showCategories(page)
      await page.getByRole('button', { name: 'All categories', exact: true }).click()
      await newTaskButton.click()
      dialog = page.getByRole('dialog', { name: 'New task' })
      const newTaskCategory = dialog.getByRole('combobox', { name: 'Category', exact: true })
      await expect(newTaskCategory).toHaveValue(origin + custom)
      await newTaskCategory.selectOption({ label: 'Inbox test' })
      await dialog.getByRole('button', { name: 'Cancel' }).click()
      await newTaskButton.click()
      await expect(newTaskCategory).toHaveValue(origin + custom)
      await dialog.getByRole('button', { name: 'Cancel' }).click()
      await showCategories(page)
      await page.getByRole('button', { name: renamedCategory, exact: true }).click()
      await page.getByRole('button', { name: /^To do / }).click()
      if (await page.locator('summary', { hasText: /^Other open tasks/ }).count()) await showOtherOpenTasks(page)

      await page.getByRole('listitem').filter({ has: created }).click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Duplicate' }).click()
      dialog = page.getByRole('dialog', { name: 'New task' })
      await expect(dialog.getByLabel('Task name')).toHaveValue('Review 群晖任务')
      await expect(dialog.getByLabel('Due date (optional)')).toHaveValue('2026-12-01')
      await expect(dialog.getByLabel('Due time (required)')).toHaveValue('22:00')
      await expect(dialog.getByLabel('Task description')).toHaveValue('Keep the checklist\nConfirm the schedule')
      await expect(dialog.getByRole('combobox', { name: 'Reminders 1' })).toHaveValue('15')
      await expect(dialog.getByRole('combobox', { name: 'Category', exact: true })).toHaveValue(origin + custom)
      expect(newTasks.size).toBe(1)
      await dialog.getByRole('button', { name: 'Cancel' }).click()
      expect(newTasks.size).toBe(1)
      await page.getByRole('listitem').filter({ has: created }).click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Duplicate' }).click()
      await dialog.getByRole('button', { name: 'Save task' }).click()
      await expect(page.getByRole('checkbox', { name: 'Review 群晖任务' })).toHaveCount(2)
      const [sourceBody, copyBody] = Array.from(newTasks.values(), (entry) => entry.body)
      expect(sourceBody.match(/^UID:.*$/m)?.[0]).not.toBe(copyBody.match(/^UID:.*$/m)?.[0])
      expect(copyBody).toContain('TRIGGER;RELATED=END:-PT15M')
      await page.getByRole('button', { name: 'Task options for Review 群晖任务' }).last().click()
      await page.getByRole('menuitem', { name: 'Delete task', exact: true }).click()
      await page.getByRole('dialog', { name: 'Delete task' }).getByRole('button', { name: 'Delete', exact: true }).click()
      await expect(created).toHaveCount(1)
      expect(newTasks.size).toBe(1)
      await page.getByRole('button', { name: 'Sync now', exact: true }).click()
      await expect(created).toBeEnabled()

      await page.getByRole('button', { name: 'Task options for Review 群晖任务' }).click()
      await page.getByRole('menuitem', { name: 'Edit', exact: true }).click()
      dialog = page.getByRole('dialog', { name: 'Edit', exact: true })
      await expect(dialog.getByLabel('Task name')).toHaveValue('Review 群晖任务')
      await expect(dialog.getByLabel('Due date (optional)')).toHaveValue('2026-12-01')
      await expect(dialog.getByLabel('Due time (required)')).toHaveValue('22:00')
      const taskCategory = dialog.getByRole('combobox', { name: 'Category', exact: true })
      await expect(taskCategory).toHaveValue(origin + custom)
      await taskCategory.selectOption({ label: 'Inbox test' })
      await expect(dialog.getByLabel('Task description')).toHaveValue('Keep the checklist\nConfirm the schedule')
      await expect(dialog.getByRole('combobox', { name: 'Reminders 1' })).toHaveValue('15')
      await dialog.getByLabel('Task name').fill('Edited 群晖任务')
      await dialog.getByLabel('Due date (optional)').fill('2026-12-02')
      await dialog.getByLabel('Due time (required)').fill('21:35')
      await dialog.getByLabel('Task description').fill('Updated notes')
      await dialog.getByRole('button', { name: 'Remove reminder 1' }).click()
      await dialog.getByRole('button', { name: 'Add reminder' }).click()
      await expect(dialog.getByRole('combobox', { name: 'Reminders 1' })).toHaveValue('0')
      await dialog.screenshot({ path: testInfo.outputPath('task-editor-edit.png') })
      refuseNextMoveRemoval = true
      await dialog.getByRole('button', { name: 'Save task' }).click()
      await expect(dialog.getByRole('alert')).toContainText('changed on the server')
      expect(newTasks.size).toBe(1)
      expect(Array.from(newTasks.keys())[0]).toContain(custom)
      expect(Array.from(newTasks.values())[0].body).toBe(originalTask)
      await dialog.getByRole('button', { name: 'Save task' }).click()
      await expect(page.getByRole('checkbox', { name: 'Edited 群晖任务' })).toBeVisible()
      await showCategories(page)
      await expect(page.getByRole('button', { name: 'Inbox test', exact: true })).toHaveAttribute('aria-pressed', 'true')
      await page.getByRole('button', { name: /^To do / }).click()
      if (await page.locator('summary', { hasText: /^Other open tasks/ }).count()) await showOtherOpenTasks(page)
      expect(newTasks.size).toBe(1)
      expect(Array.from(newTasks.keys())[0]).toContain(list)
      const editedTask = Array.from(newTasks.values())[0].body
      expect(editedTask).toContain(originalTask.match(/^UID:[^\r\n]+/m)![0])
      expect(editedTask).toContain('DUE:20261202T143500Z')
      expect(editedTask).toContain('DESCRIPTION:Updated notes')
      expect(editedTask).toMatch(/TRIGGER;RELATED=END:PT0[SH]/)
      expect(editedTask).not.toContain('-PT15M')

      const rowMenu = page.getByRole('button', { name: 'Task options for Edited 群晖任务' })
      await rowMenu.click()
      await page.getByRole('menuitem', { name: 'Edit', exact: true }).click()
      dialog = page.getByRole('dialog', { name: 'Edit', exact: true })
      await expect(dialog.getByRole('combobox', { name: 'Category', exact: true })).toHaveValue(origin + list)
      await dialog.getByRole('combobox', { name: 'Category', exact: true }).selectOption({ label: renamedCategory })
      await dialog.getByRole('button', { name: 'Save task' }).click()
      await expect(dialog).toHaveCount(0)
      await showCategories(page)
      await expect(page.getByRole('button', { name: renamedCategory, exact: true })).toHaveAttribute('aria-pressed', 'true')
      await page.getByRole('button', { name: /^To do / }).click()
      if (await page.locator('summary', { hasText: /^Other open tasks/ }).count()) await showOtherOpenTasks(page)
      expect(nativeTaskMoves).toBe(1)
      expect(newTasks.size).toBe(1)
      expect(Array.from(newTasks.keys())[0]).toContain(custom)
      expect(Array.from(newTasks.values())[0].body).toBe(editedTask)

      await rowMenu.click()
      await page.getByRole('menuitem', { name: 'Delete task', exact: true }).click()
      dialog = page.getByRole('dialog', { name: 'Delete task', exact: true })
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
      expect(newTasks.size).toBe(1)
      await rowMenu.click()
      await page.getByRole('menuitem', { name: 'Delete task', exact: true }).click()
      await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
      await expect(rowMenu).toHaveCount(0)
      expect(newTasks.size).toBe(0)

      await showCategories(page)
      await page.getByRole('button', { name: `Options for ${renamedCategory}` }).click()
      await page.getByRole('menuitem', { name: 'Delete category' }).click()
      dialog = page.getByRole('dialog', { name: 'Delete category' })
      await dialog.getByRole('button', { name: 'Cancel' }).click()
      expect(category).not.toBeNull()
      await page.getByRole('button', { name: `Options for ${renamedCategory}` }).click()
      await page.getByRole('menuitem', { name: 'Delete category' }).click()
      await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
      await expect(page.getByRole('button', { name: renamedCategory, exact: true })).toHaveCount(0)
      expect(category).toBeNull()

      await page.getByRole('button', { name: /^To do / }).click()
      await page.getByRole('button', { name: 'Task servers', exact: true }).click()
      await addTaskServer(page, 'Second test NAS', origin + otherHome)
      await showOtherOpenTasks(page)
      await expect(page.getByRole('checkbox', { name: 'Other server task' })).toBeEnabled()
      await page.getByRole('button', { name: 'Task servers', exact: true }).click()
      await page.getByRole('button', { name: 'Edit server Second test NAS' }).click()
      const editServer = page.getByRole('dialog', { name: 'Edit task server' })
      await editServer.getByLabel('Display name').fill('Other test server')
      await expect(editServer.getByLabel('Password')).toBeEmpty()
      await editServer.getByRole('button', { name: 'Save server' }).click()
      await expect(editServer).toHaveCount(0)
      await showOtherOpenTasks(page)
      await expect(page.getByRole('checkbox', { name: 'Other server task' })).toBeEnabled()
      const beforeTargetedSync = taskRequests
      const beforeOtherTargetedSync = otherTaskRequests
      await page.getByRole('button', { name: 'Sync an account or subscription' }).click()
      await expect(page.getByRole('banner').getByRole('button', { name: 'Calendar test server' })).toBeVisible()
      await page.getByRole('button', { name: 'NAS test (Tasks)', exact: true }).click()
      await expect(task).toBeEnabled()
      expect(taskRequests).toBe(beforeTargetedSync + 1)
      expect(otherTaskRequests).toBe(beforeOtherTargetedSync)
      await page.getByRole('button', { name: 'Sync an account or subscription' }).click()
      await page.getByRole('button', { name: 'Other test server (Tasks)', exact: true }).click()
      await expect(page.getByRole('checkbox', { name: 'Other server task' })).toBeEnabled()
      expect(otherTaskRequests).toBe(beforeOtherTargetedSync + 1)
      expect(taskRequests).toBe(beforeTargetedSync + 1)

      await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeVisible()
      await page.keyboard.press('m')
      const calendarHeader = page.getByRole('banner')
      await calendarHeader.getByRole('combobox', { name: 'Select year' }).selectOption('2022')
      await calendarHeader.getByRole('combobox', { name: 'Select month' }).selectOption('9')
      const dueDay = page.locator('[data-day="2022-09-01"]')
      const taskPill = dueDay.locator('[data-calendar-task]', { hasText: 'Existing NAS task' })
      await expect(taskPill).toBeVisible()
      const timedTask = dueDay.locator('[data-calendar-task]', { hasText: 'Other server task' })
      await expect(timedTask).toContainText('22:00')
      await expect(page.locator('[data-day="2022-09-02"] [data-calendar-task]')).toHaveCount(0)
      await page.screenshot({ path: testInfo.outputPath('calendar-task-overlay.png') })
      await taskPill.click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Duplicate' }).click()
      await expect(page.getByRole('dialog', { name: 'New task' }).getByLabel('Task name')).toHaveValue('Existing NAS task')
      await page.getByRole('dialog', { name: 'New task' }).getByRole('button', { name: 'Cancel' }).click()
      const settings = page.getByRole('dialog', { name: 'Settings' })
      await calendarHeader.getByRole('button', { name: 'Settings' }).click()
      await settings.getByRole('button', { name: 'Tasks', exact: true }).click()
      const display = settings.getByRole('button', { name: 'Show tasks on calendar' })
      await expect(display).toHaveAttribute('aria-pressed', 'true')
      await display.click()
      await expect(display).toHaveAttribute('aria-pressed', 'false')
      await settings.getByRole('button', { name: 'Close' }).click()
      await expect(taskPill).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Categories', exact: true })).toBeVisible()
      expect(wrongWorkspaceRequests).toBe(0)
      expect(running.errors).toEqual([])
    } finally {
      await running.close()
    }
  } finally {
    server.close()
    await once(server, 'close')
  }
})
