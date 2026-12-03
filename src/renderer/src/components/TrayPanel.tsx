import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUpRight, CalendarDays, Circle, CircleCheck, ListTodo, LogOut, RefreshCw } from 'lucide-react'
import { DateTime } from 'luxon'
import type { ExpandedOccurrence } from '@shared/event-model'
import type { TrayAction } from '@shared/ipc-contract'
import { formatClockTime, type TimeFormatPref } from '@shared/time-format'
import { SettingsProvider, useSettings, useSettingsState } from '../context/SettingsContext'
import { useTheme } from '../hooks/use-theme'
import { useTaskWorkspace } from '../hooks/use-task-workspace'
import { readVisibleOccurrences } from '../hooks/use-calendar-data'
import { calendarTaskItems, isCalendarTask, type CalendarTaskItem } from '../lib/calendar-task-items'
import { trayAgendaDays } from '../lib/tray-agenda'

function act(action: TrayAction): void {
  void window.imokecal?.tray.action(action).catch(() => {})
}

function TrayMenu() {
  const { t } = useTranslation()
  const items = [
    { action: 'agenda', icon: ListTodo, label: t('tray.title') },
    { action: 'calendar', icon: CalendarDays, label: t('tray.open') },
    { action: 'quit', icon: LogOut, label: t('tray.quit') }
  ] as const
  const menu = useRef<HTMLDivElement>(null)
  useEffect(() => { menu.current?.querySelector('button')?.focus({ preventScroll: true }) }, [])

  function moveFocus(event: KeyboardEvent<HTMLDivElement>): void {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const buttons = Array.from(event.currentTarget.querySelectorAll('button'))
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (index + (event.key === 'ArrowDown' || index === -1 ? 1 : -1) + buttons.length) % buttons.length
    event.preventDefault()
    buttons[next]?.focus()
  }

  return (
    <div ref={menu} role="menu" aria-label={t('tray.menu')} onKeyDown={moveFocus}
      className="flex h-screen flex-col gap-0.5 border border-hairline bg-surface p-1.5">
      {items.map(({ action, icon: Icon, label }, index) => (
        <button key={action} role="menuitem" type="button" onClick={() => act(action)}
          className={`flex min-h-0 flex-1 items-center gap-2 rounded-sm px-2.5 text-left text-sm hover:bg-hover focus-visible:bg-hover ${index === 0 ? 'font-bold' : ''}`}>
          <Icon size={15} className="text-muted" aria-hidden="true" />
          {label}
        </button>
      ))}
    </div>
  )
}

function TrayAgenda() {
  const { t, i18n } = useTranslation()
  const { settings: { timeFormat } } = useSettings()
  const tasks = useTaskWorkspace(true)
  const [today, setToday] = useState(() => DateTime.local().toISODate()!)
  const first = useMemo(() => DateTime.fromISO(today).startOf('day'), [today])
  const [events, setEvents] = useState<ExpandedOccurrence[]>([])
  const [loading, setLoading] = useState(true)
  const [eventsFailed, setEventsFailed] = useState(false)
  const [sync, setSync] = useState<'idle' | 'running' | 'done' | 'error'>('idle')
  const [taskError, setTaskError] = useState('')
  const request = useRef(0)
  const actionPending = useRef(false)

  const loadEvents = useCallback(async (signal?: AbortSignal) => {
    if (signal?.aborted) return
    const version = ++request.current
    const last = first.plus({ days: 6 }).endOf('day')
    const from = DateTime.min(first.toUTC(), first.setZone('utc', { keepLocalTime: true }))
    const to = DateTime.max(last.toUTC(), last.setZone('utc', { keepLocalTime: true }))
    try {
      const calendars = await window.imokecal?.calendars.list() ?? []
      const found = await readVisibleOccurrences(calendars, from.toISO()!, to.toISO()!)
      if (!signal?.aborted && request.current === version) {
        setEvents(found)
        setEventsFailed(false)
      }
    } catch {
      if (!signal?.aborted && request.current === version) setEventsFailed(true)
    } finally {
      if (!signal?.aborted && request.current === version) setLoading(false)
    }
  }, [first])

  useEffect(() => {
    const lifetime = new AbortController()
    const refresh = (): void => { void loadEvents(lifetime.signal) }
    queueMicrotask(refresh)
    const unsubscribe = window.imokecal?.sync.onChanged(refresh)
    const timer = window.setInterval(() => setToday(DateTime.local().toISODate()!), 60_000)
    return () => {
      unsubscribe?.()
      window.clearInterval(timer)
      lifetime.abort()
    }
  }, [loadEvents])

  const taskItems = tasks.sources.flatMap(({ id }) =>
    calendarTaskItems(id, tasks.snapshots[id]?.lists ?? [], t('tasks.untitled')).filter(({ task }) => !task.completed))
  const days = trayAgendaDays([...events, ...taskItems], first)
  const initialTasksLoading = !tasks.serversReady || tasks.sources.some(({ id }) => !tasks.snapshots[id])
  const tasksFailed = tasks.serverError || Object.values(tasks.snapshots).some(({ error }) => Boolean(error))
  const locale = i18n.resolvedLanguage ?? 'en'
  const dateLabel = (day: DateTime, weekday?: 'short') =>
    day.setLocale(locale).toLocaleString({ month: 'short', day: 'numeric', weekday })

  async function syncNow(): Promise<void> {
    const api = window.imokecal
    if (!api || actionPending.current) return
    actionPending.current = true
    setSync('running')
    setTaskError('')
    try {
      const [calendar, taskLists] = await Promise.allSettled([api.sync.triggerNow(), tasks.sync()])
      await loadEvents()
      setSync(calendar.status === 'fulfilled' && calendar.value.success &&
        taskLists.status === 'fulfilled' && taskLists.value ? 'done' : 'error')
    } finally {
      actionPending.current = false
    }
  }

  async function complete(item: CalendarTaskItem): Promise<void> {
    if (actionPending.current) return
    actionPending.current = true
    setTaskError('')
    try {
      const status = await tasks.changeTask(item.task.id, true, item.taskServerId)
      if (status !== 'saved') {
        setTaskError(status === 'deleted' ? t('tray.taskFailed') : t(`tasks.${status}`))
      }
    } catch {
      setTaskError(t('tray.taskFailed'))
    } finally {
      actionPending.current = false
    }
  }

  return (
    <main className="flex h-screen flex-col border border-hairline bg-surface text-primary" aria-label={t('tray.title')}>
      <header className="shrink-0 border-b border-hairline px-3.5 pb-2.5 pt-3.5">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-base font-bold">{t('tray.title')}</h1>
          <button type="button" onClick={() => act('calendar')}
            className="flex items-center gap-1.5 rounded-sm border border-hairline px-2 py-1 text-xs hover:bg-hover">
            <CalendarDays size={14} aria-hidden="true" />
            {t('tray.openFull')}
            <ArrowUpRight size={12} aria-hidden="true" />
          </button>
        </div>
        <div className="mt-2 flex min-h-7 items-center justify-between gap-2">
          <span className="text-xs text-muted">{dateLabel(first)} – {dateLabel(first.plus({ days: 6 }))}</span>
          <button type="button" title={t('tray.sync')} onClick={() => void syncNow()}
            aria-label={t('tray.sync')} disabled={sync === 'running' || tasks.busy || initialTasksLoading}
            className="flex items-center gap-1.5 rounded-sm border border-hairline px-2 py-1 text-xs hover:bg-hover disabled:opacity-50">
            <RefreshCw size={13} className={sync === 'running' ? 'animate-spin' : ''} aria-hidden="true" />
            {t(sync === 'running' ? 'tray.syncing' : 'tray.sync')}
          </button>
        </div>
        {sync === 'done' && <p role="status" className="mt-1.5 flex items-center gap-1.5 text-xs font-semibold text-green-700 dark:text-green-400">
          <CircleCheck size={15} aria-hidden="true" /> {t('tray.synced')}
        </p>}
        {sync === 'error' && <p role="alert" className="mt-1.5 text-xs text-red-600 dark:text-red-400">{t('tray.failed')}</p>}
        {taskError && <p role="alert" className="mt-1.5 text-xs text-red-600 dark:text-red-400">{taskError}</p>}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-2">
        {eventsFailed && <p role="alert" className="px-1 py-2 text-xs text-red-600 dark:text-red-400">{t('tray.eventsFailed')}</p>}
        {tasksFailed && <p role="alert" className="px-1 py-2 text-xs text-red-600 dark:text-red-400">{t('tray.tasksFailed')}</p>}
        {days.size === 0 && <p className="px-1 py-4 text-sm text-muted">
          {loading || initialTasksLoading ? t('tray.loading') : t('tray.empty')}
        </p>}
        {[...days].map(([date, rows]) => (
          <section key={date} className="mt-2">
            <h2 className="border-b border-hairline px-1.5 pb-1 text-xs font-bold text-muted">
              {dateLabel(DateTime.fromISO(date), 'short')}
            </h2>
            <ul className="pt-0.5">
              {rows.map(({ item, continues }) => (
                <AgendaItem key={item.id} item={item} timeFormat={timeFormat} continues={continues}
                  canComplete={!tasks.busy && sync !== 'running'} onComplete={complete} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </main>
  )
}

function AgendaItem({ item, timeFormat, continues, canComplete, onComplete }: {
  item: ExpandedOccurrence
  timeFormat: TimeFormatPref
  continues: boolean
  canComplete: boolean
  onComplete: (item: CalendarTaskItem) => Promise<void>
}) {
  const { t } = useTranslation()
  const label = item.allDay ? t('tray.allDay')
    : continues ? t('tray.continued') : formatClockTime(DateTime.fromISO(item.startUtc), timeFormat)
  return (
    <li className="flex min-h-9 items-center gap-2 border-b border-hairline/60 py-1 pl-1.5 pr-1 last:border-b-0">
      {isCalendarTask(item) ? (
        <button type="button" title={item.task.readOnly ? t('tasks.readOnly') : t('tasks.completeTask')}
          aria-label={`${t('tasks.completeTask')} ${item.title}`}
          disabled={!canComplete || item.task.readOnly} onClick={() => void onComplete(item)}
          className="grid size-6 shrink-0 place-items-center rounded-sm text-muted hover:bg-hover hover:text-primary disabled:opacity-50">
          <Circle size={15} aria-hidden="true" />
        </button>
      ) : (
        <span className="grid size-6 shrink-0 place-items-center" aria-hidden="true">
          <span className="size-2 rounded-full bg-muted" style={item.color ? { backgroundColor: item.color } : undefined} />
        </span>
      )}
      <span className="w-12 shrink-0 whitespace-nowrap text-xs tabular-nums text-muted">{label}</span>
      <span className="min-w-0 truncate text-[13px]" title={item.title}>{item.title}</span>
    </li>
  )
}

function TrayView({ view }: { view: 'agenda' | 'menu' }) {
  useTheme()
  const { ready } = useSettings()
  useEffect(() => {
    const escape = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape') act('dismiss')
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [])
  if (!ready) return null
  return view === 'menu' ? <TrayMenu /> : <TrayAgenda />
}

export default function TrayPanel({ view }: { view: 'agenda' | 'menu' }) {
  const settings = useSettingsState()
  return <SettingsProvider value={settings}><TrayView view={view} /></SettingsProvider>
}
