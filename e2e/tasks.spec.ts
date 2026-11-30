import { createServer, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { expect, test, type Page } from '@playwright/test'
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
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//xrncal//Local fixture//EN',
  'BEGIN:VTODO', 'UID:test-task', 'DTSTAMP:20220901T100000Z', 'DUE;VALUE=DATE:20220901',
  'SUMMARY:Existing NAS task', 'DESCRIPTION:Keep other fields', 'X-NAS-TEST:value',
  'STATUS:NEEDS-ACTION', 'PERCENT-COMPLETE:0', 'PERCENT_COMPLETE:0',
  'END:VTODO', 'END:VCALENDAR', ''
].join('\r\n')
const recurring = [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//xrncal//Local fixture//EN',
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

async function listenForReuseTest(name: string) {
  const requests = { events: 0, tasks: 0 }
  const server = createServer(async (request, response) => {
    if (request.headers.authorization !== auth) {
      response.writeHead(401).end()
      return
    }
    if (request.method === 'PROPFIND') {
      xml(response, collection(list, `${name} inbox`, 'VTODO') + collection(`${home}calendar/`, `${name} calendar`, 'VEVENT'))
    } else if (request.method === 'REPORT') {
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(Buffer.from(chunk))
      const taskQuery = Buffer.concat(chunks).toString().includes('name="VTODO"')
      if (taskQuery) requests.tasks++
      else requests.events++
      xml(response, taskQuery ? resource(href, '"reuse-fixture"', initial.replace('Existing NAS task', `${name} task`)) : '')
    } else response.writeHead(405).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing mock server address')
  return {
    url: `http://127.0.0.1:${address.port}${home}`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

test('reuses saved Synology connections in either workspace on confirmation', async () => {
  const calendarServer = await listenForReuseTest('Calendar source')
  const taskServer = await listenForReuseTest('Task source')
  try {
    const running = await launchApp()
    const { page } = running
    async function switchTo(from: 'Tasks' | 'Calendar', target: 'Tasks' | 'Calendar') {
      await page.getByRole('banner').getByRole('button', { name: from, exact: true }).click()
      await page.getByRole('menuitem', { name: target, exact: true }).click()
    }
    try {
      const calendar = await page.evaluate(async (url) => window.xrncal.auth.connectCalDav({
        provider: 'generic', serverUrl: url, username: 'task-test', password: 'fixture-only', name: 'Calendar first'
      }), calendarServer.url)
      expect(calendar.success, calendar.message).toBe(true)
      await page.reload()
      await expect(page.getByText('Calendar source calendar', { exact: true })).toBeVisible()
      await switchTo('Calendar', 'Tasks')

      const fromCalendar = page.getByRole('region', { name: 'Reuse a saved Synology calendar connection' })
      await expect(fromCalendar.getByText(/Calendar first · task-test@/)).toBeVisible()
      expect(calendarServer.requests.tasks).toBe(0)
      const candidates = await page.evaluate(() => window.xrncal.connections.listReusable('tasks'))
      expect(candidates).toHaveLength(1)
      expect(Object.keys(candidates[0]).sort()).toEqual(['host', 'id', 'name', 'username'])
      await fromCalendar.getByRole('button', { name: 'Use for Tasks' }).click()
      await expect(page.getByRole('checkbox', { name: 'Calendar source task' })).toBeVisible()
      await expect(fromCalendar).toHaveCount(0)
      expect(calendarServer.requests.tasks).toBeGreaterThan(0)
      expect(await page.evaluate(() => window.xrncal.tasks.servers())).toHaveLength(1)
      const converted = await page.evaluate((sourceId) => window.xrncal.connections.reuse('tasks', sourceId), candidates[0].id)
      expect((await page.evaluate(() => window.xrncal.tasks.servers())).map((server) => server.id)).toEqual([converted])

      await page.getByRole('button', { name: 'Task servers', exact: true }).click()
      await addTaskServer(page, 'Tasks first', taskServer.url)
      await expect(page.getByRole('checkbox', { name: 'Task source task' })).toBeVisible()
      expect(taskServer.requests.events).toBe(0)
      await switchTo('Tasks', 'Calendar')
      const fromTasks = page.getByRole('region', { name: 'Reuse a saved Synology task connection' })
      await expect(fromTasks.getByText(/Tasks first · task-test@/)).toBeVisible()
      expect(taskServer.requests.events).toBe(0)
      await fromTasks.getByRole('button', { name: 'Use for Calendar' }).click()
      await expect(page.getByText('Task source calendar', { exact: true })).toBeVisible()
      await expect(fromTasks).toHaveCount(0)
      expect(taskServer.requests.events).toBeGreaterThan(0)

      await switchTo('Calendar', 'Tasks')
      await page.getByRole('button', { name: 'Task servers', exact: true }).click()
      await page.getByRole('button', { name: 'Remove server Calendar first', exact: true }).click()
      await page.getByRole('button', { name: 'Remove task server', exact: true }).click()
      await expect(page.getByRole('button', { name: 'Use for Tasks' })).toBeVisible()
      await switchTo('Tasks', 'Calendar')
      await expect(page.getByText('Calendar source calendar', { exact: true })).toBeVisible()
      expect(running.errors).toEqual([])
    } finally {
      await running.close()
    }
  } finally {
    await Promise.all([calendarServer.close(), taskServer.close()])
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
      const connected = await page.evaluate(async (url) => window.xrncal?.auth.connectCalDav({
        provider: 'generic', serverUrl: url, username: 'task-test', password: 'fixture-only', name: 'Calendar test server'
      }), origin + calendarHome)
      expect(connected?.success, connected?.message).toBe(true)
      await page.reload()
      await expect(page.getByText('Calendar only', { exact: true })).toBeVisible()
      await page.getByRole('button', { name: 'Sync an account or subscription' }).click()
      await expect(page.getByRole('banner').getByRole('button', { name: 'Calendar test server' })).toBeVisible()
      await page.keyboard.press('Escape')
      await page.getByRole('banner').getByRole('button', { name: 'Calendar', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Tasks', exact: true }).click()
      await expect(page.getByText('Add a Synology task server to view its tasks.')).toBeVisible()
      expect(taskRequests).toBe(0)
      await addTaskServer(page, 'NAS test', origin + home)
      const task = page.getByRole('checkbox', { name: 'Existing NAS task' })
      await expect(task).toBeEnabled()
      await expect(page.getByText(/Overdue/).first()).toBeVisible()
      await expect(page.getByRole('checkbox', { name: 'Weekly task' })).toBeDisabled()
      await expect(page.getByRole('button', { name: 'Inbox test', exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Previous month' })).toBeVisible()
      await page.getByRole('button', { name: 'Collapse sidebar' }).click()
      await expect(page.getByRole('button', { name: 'Inbox test', exact: true })).toHaveCount(0)
      await page.getByRole('button', { name: 'Expand sidebar' }).click()
      await expect(page.getByRole('button', { name: 'Inbox test', exact: true })).toBeVisible()
      await page.screenshot({ path: testInfo.outputPath('task-view.png') })

      const recurringChanges = await page.evaluate(async () => {
        const service = window.xrncal.tasks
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
      await page.getByRole('button', { name: 'Task options for Weekly task' }).click()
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
      const tabs = await page.getByRole('button', { name: /^To do / }).boundingBox()
      const button = await newTaskButton.boundingBox()
      expect(tabs && button && button.x > tabs.x && Math.abs(button.y - tabs.y) < 5).toBe(true)
      await newTaskButton.click()
      dialog = page.getByRole('dialog', { name: 'New task' })
      await expect(dialog.getByRole('combobox', { name: 'Category', exact: true })).toHaveValue(origin + custom)
      await expect(dialog.getByRole('button', { name: 'Save task' })).toBeDisabled()
      await expect(dialog.getByRole('button', { name: 'Add reminder' })).toBeDisabled()
      await dialog.getByLabel('Task name').fill('Review 群晖任务')
      await dialog.getByLabel('Due date (optional)').fill('2026-12-01')
      await dialog.getByLabel('Due time (optional)').fill('22:00')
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
      await expect(created).toBeVisible()
      await expect(created).not.toBeChecked()
      expect(newTasks.size).toBe(1)
      const originalTask = Array.from(newTasks.values())[0].body
      expect(originalTask).toContain('DUE:20261201T150000Z')
      expect(originalTask).toContain('DESCRIPTION:Keep the checklist\\nConfirm the schedule')
      expect(originalTask).toContain('TRIGGER;RELATED=END:-PT15M')
      await page.getByRole('listitem').filter({ has: created }).click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Duplicate' }).click()
      dialog = page.getByRole('dialog', { name: 'New task' })
      await expect(dialog.getByLabel('Task name')).toHaveValue('Review 群晖任务')
      await expect(dialog.getByLabel('Due date (optional)')).toHaveValue('2026-12-01')
      await expect(dialog.getByLabel('Due time (optional)')).toHaveValue('22:00')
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
      await expect(dialog.getByLabel('Due time (optional)')).toHaveValue('22:00')
      const taskCategory = dialog.getByRole('combobox', { name: 'Category', exact: true })
      await expect(taskCategory).toHaveValue(origin + custom)
      await taskCategory.selectOption({ label: 'Inbox test' })
      await expect(dialog.getByLabel('Task description')).toHaveValue('Keep the checklist\nConfirm the schedule')
      await expect(dialog.getByRole('combobox', { name: 'Reminders 1' })).toHaveValue('15')
      await dialog.getByLabel('Task name').fill('Edited 群晖任务')
      await dialog.getByLabel('Due date (optional)').fill('2026-12-02')
      await dialog.getByLabel('Due time (optional)').fill('21:35')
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
      await expect(page.getByRole('button', { name: 'Inbox test', exact: true })).toHaveAttribute('aria-pressed', 'true')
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
      await expect(page.getByRole('button', { name: renamedCategory, exact: true })).toHaveAttribute('aria-pressed', 'true')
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

      await page.getByRole('button', { name: 'Task servers', exact: true }).click()
      await addTaskServer(page, 'Second test NAS', origin + otherHome)
      await expect(page.getByRole('checkbox', { name: 'Other server task' })).toBeEnabled()
      await page.getByRole('button', { name: 'Task servers', exact: true }).click()
      await page.getByRole('button', { name: 'Edit server Second test NAS' }).click()
      const editServer = page.getByRole('dialog', { name: 'Edit task server' })
      await editServer.getByLabel('Display name').fill('Other test server')
      await expect(editServer.getByLabel('Password')).toBeEmpty()
      await editServer.getByRole('button', { name: 'Save server' }).click()
      await expect(editServer).toHaveCount(0)
      await expect(page.getByRole('checkbox', { name: 'Other server task' })).toBeEnabled()
      const beforeTargetedSync = taskRequests
      const beforeOtherTargetedSync = otherTaskRequests
      await page.getByRole('button', { name: 'Sync a server' }).click()
      await expect(page.getByRole('button', { name: 'Calendar test server' })).toHaveCount(0)
      await page.getByRole('button', { name: 'NAS test', exact: true }).click()
      await expect(task).toBeEnabled()
      expect(taskRequests).toBe(beforeTargetedSync + 1)
      expect(otherTaskRequests).toBe(beforeOtherTargetedSync)
      await page.getByRole('button', { name: 'Sync a server' }).click()
      await page.getByRole('button', { name: 'Other test server', exact: true }).click()
      await expect(page.getByRole('checkbox', { name: 'Other server task' })).toBeEnabled()
      expect(otherTaskRequests).toBe(beforeOtherTargetedSync + 1)
      expect(taskRequests).toBe(beforeTargetedSync + 1)

      await page.getByRole('banner').getByRole('button', { name: 'Tasks', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Calendar', exact: true }).click()
      await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeVisible()
      await page.getByRole('button', { name: 'Sync an account or subscription' }).click()
      await expect(page.getByRole('banner').getByRole('button', { name: 'Calendar test server' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'NAS test', exact: true })).toHaveCount(0)
      await page.keyboard.press('Escape')
      await page.keyboard.press('m')
      const calendarHeader = page.getByRole('banner')
      await calendarHeader.getByRole('combobox', { name: 'Select year' }).selectOption('2022')
      await calendarHeader.getByRole('combobox', { name: 'Select month' }).selectOption('9')
      const dueDay = page.locator('[data-day="2022-09-01"]')
      const display = page.getByRole('checkbox', { name: 'Show tasks on calendar' })
      await expect(dueDay.locator('[data-calendar-task]')).toHaveCount(0)
      await display.click()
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
      await display.click()
      await expect(taskPill).toHaveCount(0)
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
