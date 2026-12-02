import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DateTime } from 'luxon'
import { Check, MoreHorizontal } from 'lucide-react'
import type { CalDavTask, CalDavTaskList } from '@shared/task-model'
import { formatClockTimeStr } from '@shared/time-format'
import { useDisplayPreferences } from '../../context/DisplayPreferencesContext'
import { useToday } from '../../hooks/use-now'
import { ContextMenu, type ContextMenuEntry } from '../ui'

type TaskSource = { serverId: string; lists: CalDavTaskList[] }
type AgendaRow = { task: CalDavTask; serverId: string; color?: string; category: string; when: string }
type SortOrder = 'ascending' | 'descending'
type TaskTab = 'categories' | 'pending' | 'completed'

function dueKey(task: CalDavTask) {
  return task.dueDate ? `${task.dueDate}T${task.dueTime ?? '00:00'}` : ''
}

function taskTime(task: CalDavTask) {
  return task.completed && task.completedAt
    ? DateTime.fromISO(task.completedAt).toLocal().toFormat("yyyy-MM-dd'T'HH:mm:ss")
    : dueKey(task)
}

function compareRows(a: AgendaRow, b: AgendaRow, direction: SortOrder) {
  const first = a.when
  const second = b.when
  if (!first || !second) return Number(!first) - Number(!second) || a.task.title.localeCompare(b.task.title)
  return (direction === 'ascending' ? first.localeCompare(second) : second.localeCompare(first)) ||
    a.task.title.localeCompare(b.task.title)
}

export function SidebarTaskAgenda({ sources, busy, loading, tab, onTabChange, categories, error, onToggle, entries }: {
  sources: TaskSource[]
  busy: boolean
  loading: boolean
  tab: TaskTab
  onTabChange: (value: TaskTab) => void
  categories: ReactNode
  error?: string
  onToggle: (task: CalDavTask, serverId: string) => void
  entries: (task: CalDavTask, serverId: string) => ContextMenuEntry[]
}) {
  const { t, i18n } = useTranslation()
  const { timeFormat } = useDisplayPreferences()
  const today = useToday()
  const firstDate = today.toISODate()!
  const lastDate = today.plus({ days: 6 }).toISODate()!
  const [pendingSort, setPendingSort] = useState<SortOrder>('ascending')
  const [completedSort, setCompletedSort] = useState<SortOrder>('descending')
  const [menu, setMenu] = useState<{ x: number; y: number; row: AgendaRow; anchor: HTMLElement } | null>(null)
  const rows = useMemo(() => sources.flatMap(({ serverId, lists }) => lists.flatMap((list) =>
    list.tasks.map((task) => ({ task, serverId, color: list.color, category: list.name || t('tasks.inbox'), when: taskTime(task) }))
  )), [sources, t])
  const isUpcoming = ({ task }: AgendaRow) => Boolean(task.dueDate && task.dueDate >= firstDate && task.dueDate <= lastDate)
  const pending = rows.filter(({ task }) => !task.completed)
  const upcoming = pending.filter(isUpcoming)
  const other = pending.filter((row) => !isUpcoming(row))
  const done = rows.filter(({ task }) => task.completed)
  const completed = tab === 'completed'
  const sort = completed ? completedSort : pendingSort

  function labelTime(task: CalDavTask) {
    if (task.completed && task.completedAt) {
      return DateTime.fromISO(task.completedAt).toLocal().setLocale(i18n.language).toLocaleString(DateTime.DATETIME_MED)
    }
    if (!task.dueDate) return ''
    const date = DateTime.fromISO(task.dueDate).setLocale(i18n.language).toLocaleString(DateTime.DATE_MED)
    const due = task.dueTime ? `${date} ${formatClockTimeStr(task.dueTime, timeFormat)}` : date
    return !task.completed && task.dueDate < firstDate ? t('tasks.overdue', { date: due }) : due
  }

  function renderRows(items: AgendaRow[], label: string) {
    return (
      <ul aria-label={label} className="divide-y divide-hairline">
        {[...items].sort((a, b) => compareRows(a, b, sort)).map((row) => {
          const { task, serverId, color, category } = row
          const title = task.title || t('tasks.untitled')
          const due = labelTime(task)
          return (
            <li key={`${serverId}:${task.id}`} className="flex items-start gap-1 rounded-md p-1 hover:bg-hover"
              onDoubleClick={() => onToggle(task, serverId)}
              onContextMenu={(event) => {
                event.preventDefault()
                setMenu({ x: event.clientX, y: event.clientY, row, anchor: event.currentTarget })
              }}>
              <button type="button" role="checkbox" aria-label={title} aria-checked={task.completed}
                title={task.canEditSeries ? t('tasks.seriesTextOnly') : task.readOnly ? t('tasks.readOnly') : undefined}
                className="gc-icon-btn h-6 w-6 shrink-0" disabled={busy || task.readOnly}
                onClick={(event) => { if (event.detail < 2) onToggle(task, serverId) }}
                onDoubleClick={(event) => event.stopPropagation()}>
                <span aria-hidden="true" className={`grid h-3.5 w-3.5 place-items-center rounded-full border ${task.completed ? 'border-accent bg-accent text-white' : 'border-current text-muted'}`}>
                  {task.completed && <Check className="h-2.5 w-2.5" />}
                </span>
              </button>
              <div className="min-w-0 flex-1 py-0.5" title={title}>
                <div className={`truncate text-xs ${task.completed ? 'text-secondary line-through' : 'text-primary'}`}>{title}</div>
                <div className="flex items-center gap-1 truncate text-[10px] text-muted" title={due ? `${category} · ${due}` : category}>
                  {color && <span className="h-1.5 w-1.5 shrink-0 rounded-sm" style={{ backgroundColor: color }} />}
                  <span className="truncate">{due ? `${due} · ${category}` : category}</span>
                </div>
              </div>
              <button type="button" className="gc-icon-btn h-6 w-6 shrink-0" aria-haspopup="menu"
                aria-expanded={menu?.row.task.id === task.id && menu.row.serverId === serverId}
                aria-label={t('tasks.taskOptions', { name: title })}
                onDoubleClick={(event) => event.stopPropagation()}
                onClick={(event) => {
                  const box = event.currentTarget.getBoundingClientRect()
                  setMenu({ x: box.left, y: box.bottom + 3, row, anchor: event.currentTarget })
                }}>
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>
            </li>
          )
        })}
      </ul>
    )
  }

  return (
    <div className="border-t border-hairline pt-2">
      <div className="flex items-center gap-1">
        {([
          { id: 'categories', label: t('tasks.categories') },
          { id: 'pending', label: `${t('tasks.pending')} ${upcoming.length}` },
          { id: 'completed', label: `${t('tasks.completed')} ${done.length}` }
        ] as const).map(({ id, label }) => (
          <button key={id} type="button" aria-pressed={tab === id}
            className={`rounded-md px-1.5 py-1 text-xs hover:bg-hover ${tab === id ? 'bg-hover text-accent' : 'text-secondary'}`}
            onClick={() => { setMenu(null); onTabChange(id) }}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'categories' ? categories : <>
      <div className="flex justify-end pt-1">
        <select className="gc-input max-w-full px-1.5 py-0.5 text-[11px]" aria-label={t('tasks.sortOrder')}
          value={sort} onChange={(event) => (completed ? setCompletedSort : setPendingSort)(event.target.value as SortOrder)}>
          <option value="ascending">{t('tasks.sortAscending')}</option>
          <option value="descending">{t('tasks.sortDescending')}</option>
        </select>
      </div>
      {error && <p role="alert" className="mt-2 break-words text-xs text-today">{error}</p>}
      {loading && <p role="status" className="py-2 text-xs text-muted">{t('tasks.loading')}</p>}
      {(!loading || rows.length > 0) && (completed ? (
        done.length ? renderRows(done, t('tasks.completed')) : <p className="py-2 text-xs text-muted">{t('tasks.noCompleted')}</p>
      ) : (
        <section aria-label={t('tasks.upcoming')}>
          <h3 className="px-1 pt-2 pb-1 text-[11px] font-medium text-muted">{t('tasks.upcoming')}</h3>
          {upcoming.length ? renderRows(upcoming, t('tasks.upcoming')) : <p className="px-1 pb-1 text-xs text-muted">{t('tasks.noUpcoming')}</p>}
          {other.length > 0 && (
            <details className="mt-1">
              <summary className="cursor-pointer px-1 py-1 text-xs text-secondary">{t('tasks.otherPending')} {other.length}</summary>
              {renderRows(other, t('tasks.otherPending'))}
            </details>
          )}
        </section>
      ))}
      </>}
      <ContextMenu at={menu} anchor={menu?.anchor} onClose={() => setMenu(null)}
        entries={menu ? entries(menu.row.task, menu.row.serverId) : []} />
    </div>
  )
}
