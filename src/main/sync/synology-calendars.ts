import type { CalDavTaskListChange } from '@shared/task-model'
import type { SynologyCalendarDeleteResult } from '@shared/event-model'
import type { CalDavCredentials } from './caldav-adapter'
import { isSynologyTaskInbox, normalizeCalendarColor } from './caldav-discover'
import { fetchWithTimeout, readTextWithin } from './http'

const calendarFlags = {
  is_hidden_in_cal: false,
  is_hidden_in_list: false,
  notify_alarm_by_browser: true,
  notify_alarm_by_mail: false,
  notify_evt_by_browser: true,
  notify_evt_by_mail: false,
  notify_import_cal_by_browser: true,
  notify_import_cal_by_mail: false
}

type SynologyCalendar = Partial<typeof calendarFlags> & {
  cal_id?: string
  original_cal_id?: string
  cal_type?: string
  cal_displayname?: string
  cal_color?: string
  cal_description?: string
  cal_privilege?: string
  default_calendar?: boolean
}

function collectionId(href: string): string {
  const path = new URL(href).pathname.replace(/^.*?\/caldav(?:\.php)?(?=\/)/, '')
  return decodeURIComponent(path).replace(/\/+$/, '')
}

type CalendarApi = <T>(method: string, params: Record<string, string | boolean>) => Promise<T | undefined>
type CalendarDetails = { name: string; color: string }
type IdentifiedCalendar = SynologyCalendar & { cal_id: string }

async function withSynologyCalendar<T>(credentials: CalDavCredentials, use: (call: CalendarApi) => Promise<T>): Promise<T> {
  const url = new URL('/webapi/entry.cgi', credentials.url).href
  async function request<T>(params: Record<string, string>, token?: string): Promise<T | undefined> {
    const response = await fetchWithTimeout(url, {
      method: 'POST',
      body: new URLSearchParams(params),
      headers: token ? { 'X-SYNO-TOKEN': token } : {},
      redirect: 'error'
    })
    if (!response.ok) throw new Error(`Synology Calendar API: HTTP ${response.status}`)
    const result = JSON.parse(await readTextWithin(response, url, 2 * 1024 * 1024)) as
      { success?: boolean; data?: T; error?: { code?: number } }
    if (result.success !== true) {
      throw new Error(`Synology Calendar API: ${params.method} failed (${result.error?.code ?? 'unknown'})`)
    }
    return result.data
  }

  const auth = { api: 'SYNO.API.Auth', version: '6', session: 'Calendar' }
  const login = await request<{ sid?: string; synotoken?: string }>({
    ...auth, method: 'login', format: 'sid', enable_syno_token: 'yes',
    account: credentials.username, passwd: credentials.password
  })
  const sid = login?.sid
  if (typeof sid !== 'string' || !sid) throw new Error('Synology Calendar API did not return a session')
  const token = typeof login.synotoken === 'string' ? login.synotoken : undefined

  const call = <T>(method: string, params: Record<string, string | boolean>) => {
    // Encode the Calendar API's method parameters as JSON values inside the
    // form. WebAPI's routing and session fields use plain form values.
    const values = Object.fromEntries(Object.entries(params).map(([key, value]) => [key, JSON.stringify(value)]))
    return request<T>({ api: 'SYNO.Cal.Cal', version: '5', method, _sid: sid, ...values }, token)
  }
  try {
    return await use(call)
  } finally {
    await request({ ...auth, method: 'logout', _sid: sid }, token).catch(() => undefined)
  }
}

async function createCalendar(call: CalendarApi, type: 'event' | 'todo', details: CalendarDetails): Promise<void> {
  await call('create', {
    ...calendarFlags,
    cal_type: type, cal_displayname: details.name, cal_description: '', cal_color: details.color
  })
}

export function createSynologyEventCalendar(credentials: CalDavCredentials, details: CalendarDetails): Promise<void> {
  return withSynologyCalendar(credentials, (call) => createCalendar(call, 'event', details))
}

async function findCalendar(call: CalendarApi, type: 'all' | 'todo', href: string) {
  const expected = collectionId(href)
  const data = await call<{ list?: SynologyCalendar[] }>('list', { cal_type: type })
  const matches = (Array.isArray(data?.list) ? data.list : []).filter((entry) =>
    (type === 'all' || entry.cal_type === type) && typeof entry.cal_id === 'string' &&
    [entry.cal_id, entry.original_cal_id].some((id) => typeof id === 'string' && id.replace(/\/+$/, '') === expected))
  const current = matches[0]
  return matches.length === 1 && current.cal_id ? { ...current, cal_id: current.cal_id } : undefined
}

function isSharedCalendar(calendar: IdentifiedCalendar): boolean {
  return Boolean(calendar.original_cal_id &&
    calendar.original_cal_id.replace(/\/+$/, '') !== calendar.cal_id.replace(/\/+$/, ''))
}

async function setCalendar(call: CalendarApi, type: 'event' | 'todo', current: IdentifiedCalendar, details: CalendarDetails) {
  await call('set', {
    ...Object.fromEntries(Object.entries(calendarFlags).map(([key, fallback]) => [
      key, current[key as keyof typeof calendarFlags] ?? fallback
    ])),
    cal_type: type, cal_id: current.cal_id, original_cal_id: current.original_cal_id ?? current.cal_id,
    cal_displayname: details.name, cal_color: details.color, cal_description: current.cal_description ?? ''
  })
}

const pendingEventChanges = new Map<string, Promise<unknown>>()

function changeEventCalendar<T>(credentials: CalDavCredentials, href: string, use: (call: CalendarApi) => Promise<T>): Promise<T> {
  // The API writes all calendar properties at once. A rename and colour change must not reuse the same old metadata.
  const previous = pendingEventChanges.get(href)
  const request = (previous?.catch(() => {}) ?? Promise.resolve()).then(() => withSynologyCalendar(credentials, use))
  pendingEventChanges.set(href, request)
  return request.finally(() => {
    if (pendingEventChanges.get(href) === request) pendingEventChanges.delete(href)
  })
}

export function updateSynologyEventCalendar(credentials: CalDavCredentials, href: string,
  changes: Partial<CalendarDetails>): Promise<'saved' | 'refused'> {
  return changeEventCalendar<'saved' | 'refused'>(credentials, href, async (call) => {
    const calendar = await findCalendar(call, 'all', href)
    if (!calendar || calendar.cal_type !== 'event' || calendar.cal_privilege === 'RO' || isSharedCalendar(calendar)) return 'refused'
    const name = changes.name ?? calendar.cal_displayname
    const color = normalizeCalendarColor(changes.color ?? calendar.cal_color)
    if (!name || !color) throw new Error('Synology did not return the calendar name and colour needed to update it')
    await setCalendar(call, 'event', calendar, { name, color: color.toUpperCase() })
    return 'saved'
  })
}

export async function deleteSynologyEventCalendar(credentials: CalDavCredentials, href: string): Promise<SynologyCalendarDeleteResult> {
  if (isSynologyTaskInbox(new URL(href))) return { success: false, reason: 'taskInbox' }
  return changeEventCalendar<SynologyCalendarDeleteResult>(credentials, href, async (call) => {
    const calendar = await findCalendar(call, 'all', href)
    if (calendar?.cal_type === 'todo') return { success: false, reason: calendar.default_calendar ? 'taskInbox' : 'taskList' }
    if (calendar?.cal_type !== 'event') return { success: false, reason: 'unmatched' }
    if (calendar.default_calendar) return { success: false, reason: 'defaultCalendar' }
    if (isSharedCalendar(calendar)) return { success: false, reason: 'sharedCalendar' }
    if (calendar.cal_privilege === 'RO') return { success: false, reason: 'readOnly' }
    await call('delete', { cal_id: calendar.cal_id })
    return { success: true }
  })
}

/** Synology's Calendar API supports list operations on servers that refuse
 * WebDAV collection deletion. The saved CalDAV sign-in stays in main. */
export function changeSynologyTaskList(credentials: CalDavCredentials, change: CalDavTaskListChange): Promise<void> {
  return withSynologyCalendar(credentials, async (call) => {
    if (change.action === 'create') {
      await createCalendar(call, 'todo', change.details)
      return
    }

    const current = await findCalendar(call, 'todo', change.id)
    if (!current || current.cal_privilege === 'RO') throw new Error('Synology Calendar API could not identify one writable task list')
    if (change.action === 'delete') {
      if (current.default_calendar) throw new Error('The default task list cannot be deleted')
      await call('delete', { cal_id: current.cal_id })
    } else {
      await setCalendar(call, 'todo', current, change.details)
    }
  })
}
