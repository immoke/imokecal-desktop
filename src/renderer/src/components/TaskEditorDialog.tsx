import { useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { AlignLeft, Bell, Clock, Inbox, Minus, Plus, Type, X, type LucideIcon } from 'lucide-react'
import { TIMED_REMINDER_PRESETS } from '@shared/reminders'
import { parsePastedDateTime } from '@shared/pasted-date-time'
import {
  isTaskReminderTime, MAX_TASK_DESCRIPTION_LENGTH, MAX_TASK_REMINDERS, MAX_TASK_TITLE_LENGTH,
  type CalDavTask, type CalDavTaskList, type CreateTaskInput, type TaskDetails, type UpdateTaskInput
} from '@shared/task-model'
import { useDisplayPreferences } from '../context/DisplayPreferencesContext'
import { useDialogFocus } from '../hooks/use-dialog-focus'
import { reminderLabel } from '../lib/reminder-labels'
import { TimePicker } from './ui'

const fieldClass = 'gc-input w-full min-w-0 px-2.5 py-1.5 scheme-light dark:scheme-dark'

interface CategoryChoices {
  lists: CalDavTaskList[]
  defaultListId: string
}

type TaskEditorDialogProps = {
  onClose: () => void
} & (
  | (CategoryChoices & { mode: 'create'; defaultDueDate: string; copyFrom?: CalDavTask; onSave: (input: CreateTaskInput) => Promise<void> })
  | (CategoryChoices & { mode: 'edit'; task: CalDavTask; onSave: (input: UpdateTaskInput) => Promise<void> })
  | { mode: 'delete'; task: CalDavTask; onSave: () => Promise<void> }
)

export function TaskEditorDialog(props: TaskEditorDialogProps) {
  const { t } = useTranslation()
  const { timeFormat, dateFormat } = useDisplayPreferences()
  const { ref: formRef, onKeyDown: trapTab } = useDialogFocus<HTMLFormElement>()
  const [requestId] = useState(() => crypto.randomUUID())
  const initial = props.mode === 'create' ? props.copyFrom : props.task
  const [title, setTitle] = useState(initial?.title ?? '')
  const [listId, setListId] = useState(props.mode === 'delete' ? '' : props.defaultListId)
  const [dueDate, setDueDate] = useState(initial?.dueDate ?? (props.mode === 'create' ? props.defaultDueDate : ''))
  const [dueTime, setDueTime] = useState(initial?.dueTime ?? '')
  const [allDay, setAllDay] = useState(!initial?.dueTime)
  const [description, setDescription] = useState(initial?.description ?? '')
  const [reminders, setReminders] = useState(initial?.reminderMinutes ?? [])
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const deleting = props.mode === 'delete'
  const seriesTextOnly = props.mode === 'edit' && props.task.canEditSeries
  const readOnly = props.mode === 'edit' && props.task.readOnly && !seriesTextOnly
  const heading = t(props.mode === 'create' ? 'tasks.createTask' : deleting ? 'tasks.deleteTask' :
    readOnly ? 'tasks.taskDetails' : 'tasks.editTask')
  const validDeadline = allDay ? Boolean(dueDate || reminders.length === 0) : Boolean(dueDate && isTaskReminderTime(dueTime))
  const canSave = !readOnly && !submitting && (deleting || (title.trim() && (seriesTextOnly || validDeadline) &&
    props.lists.some((list) => list.id === listId)))
  const onClose = props.onClose
  const nextReminder = TIMED_REMINDER_PRESETS.find((minutes) => !reminders.includes(minutes))

  function changeDate(date: string) {
    setDueDate(date)
    if (!date) setDueTime('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSave) return
    setSubmitting(true)
    setError('')
    try {
      const details: TaskDetails = {
        title: title.trim(), dueDate: dueDate || undefined, dueTime: allDay ? null : dueTime
      }
      if (props.mode === 'delete') await props.onSave()
      else if (props.mode === 'edit') {
        if (description !== (props.task.description ?? '')) details.description = description
        const previous = props.task.reminderMinutes ?? []
        const minutes = [...reminders].sort((a, b) => a - b)
        if (!seriesTextOnly && previous.join() !== minutes.join()) details.reminderMinutes = minutes
        await props.onSave({ ...details, listId })
      } else await props.onSave({ requestId, listId, ...details, description, reminderMinutes: reminders })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setError(message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, ''))
      setSubmitting(false)
    }
  }

  return (
    <div className="gc-overlay" onMouseDown={(event) => {
      if (event.currentTarget === event.target && !submitting) onClose()
    }}>
      <form ref={formRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={heading}
        className={`gc-dialog w-full ${deleting ? 'max-w-sm' : 'max-w-[30rem]'}`}
        onSubmit={(event) => void submit(event)} onKeyDown={(event) => {
          trapTab(event)
          if (event.key === 'Escape' && !submitting) {
            event.preventDefault()
            event.stopPropagation()
            onClose()
          }
        }}>
        <header className="flex shrink-0 items-center justify-between border-b border-hairline px-5">
          <h2 className="border-b-2 border-accent py-3 text-sm font-semibold">{heading}</h2>
          <button type="button" className="gc-icon-btn ml-3" aria-label={t('common.close')} disabled={submitting} onClick={onClose}>
            <X className="h-4 w-4" />
          </button>
        </header>
        <div className="overflow-y-auto px-5 py-4">
          {deleting ? <p className="text-sm">{t('tasks.deleteTaskConfirm', { name: title || t('tasks.untitled') })}</p> : (
            <fieldset className="grid min-w-0 gap-2.5" disabled={readOnly}>
              <TaskField icon={Type}>
                <input className={`${fieldClass} font-medium`} required autoFocus maxLength={MAX_TASK_TITLE_LENGTH}
                  aria-label={t('tasks.taskTitle')} placeholder={t('tasks.titlePlaceholder')}
                  value={title} disabled={submitting} onChange={(event) => setTitle(event.target.value)} />
              </TaskField>
              <TaskField icon={Clock}>
                <div className="flex flex-wrap items-center gap-2">
                  <input type="date" className={fieldClass + ' flex-1 basis-36'} aria-label={t('tasks.taskDueDate')} value={dueDate}
                    disabled={submitting || seriesTextOnly} onChange={(event) => changeDate(event.target.value)}
                    onPaste={(event) => {
                      if (submitting || seriesTextOnly || readOnly) return
                      const parsed = parsePastedDateTime(event.clipboardData.getData('text/plain'), dateFormat)
                      if (!parsed) return
                      event.preventDefault()
                      changeDate(parsed.date)
                      if (parsed.time) {
                        setAllDay(false)
                        setDueTime(parsed.time)
                      }
                    }} />
                  <label className="flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap text-xs text-secondary">
                    <input type="checkbox" checked={allDay} disabled={submitting || seriesTextOnly}
                      onChange={(event) => setAllDay(event.target.checked)} />
                    {t('tasks.allDay')}
                  </label>
                  {!allDay && (
                    <div className="min-w-28 flex-1">
                      <TimePicker ariaLabel={t('tasks.requiredDueTime')} value={dueTime} onChange={setDueTime}
                        disabled={submitting || seriesTextOnly || readOnly || !dueDate} boxed align="right" />
                    </div>
                  )}
                </div>
              </TaskField>
              <TaskField icon={Inbox}>
                <select className={fieldClass} aria-label={t('tasks.taskCategory')} value={listId}
                  disabled={submitting || seriesTextOnly} onChange={(event) => setListId(event.target.value)}>
                  {props.lists.map((list) => <option key={list.id} value={list.id}>{list.name || t('tasks.inbox')}</option>)}
                </select>
              </TaskField>
              <TaskField icon={AlignLeft}>
                <textarea className={`${fieldClass} resize-y`} rows={2} maxLength={MAX_TASK_DESCRIPTION_LENGTH}
                  aria-label={t('tasks.taskDescription')} placeholder={t('tasks.descriptionPlaceholder')}
                  value={description} disabled={submitting} onChange={(event) => setDescription(event.target.value)} />
              </TaskField>
              <TaskField icon={Bell}>
                {seriesTextOnly ? <p className="py-1.5 text-xs text-secondary">{t('tasks.seriesTextOnly')}</p> : <div className="grid gap-2">
                  {reminders.map((minutes, index) => (
                    <div key={minutes} className="flex items-center gap-2">
                      <select className={fieldClass} aria-label={`${t('reminders.label')} ${index + 1}`} value={minutes} disabled={submitting}
                        onChange={(event) => {
                          const next = Number(event.target.value)
                          setReminders((current) => current.map((value) => value === minutes ? next : value))
                        }}>
                        {[...new Set([...TIMED_REMINDER_PRESETS, minutes])].sort((a, b) => a - b).map((preset) => (
                          <option key={preset} value={preset} disabled={preset !== minutes && reminders.includes(preset)}>
                            {preset === 0 ? t('tasks.atDue') : reminderLabel(t, { minutesBefore: preset }, false, timeFormat)}
                          </option>
                        ))}
                      </select>
                      <button type="button" className="gc-icon-btn border border-hairline"
                        aria-label={t('tasks.removeReminder', { number: index + 1 })} disabled={submitting}
                        onClick={() => setReminders((current) => current.filter((value) => value !== minutes))}>
                        <Minus className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <button type="button" className="gc-btn" disabled={submitting || !dueDate || reminders.length >= MAX_TASK_REMINDERS || nextReminder === undefined}
                      onClick={() => { if (nextReminder !== undefined) setReminders((current) => [...current, nextReminder]) }}>
                      <Plus className="h-4 w-4" />
                      {t('reminders.add')}
                    </button>
                    {!dueDate && <span className="text-xs text-muted">{t('tasks.reminderNeedsDue')}</span>}
                  </div>
                </div>}
              </TaskField>
            </fieldset>
          )}
          {error && <p role="alert" className="mt-3 break-words text-sm text-today">{error}</p>}
        </div>
        <footer className="flex shrink-0 justify-end gap-2 border-t border-hairline bg-surface/60 px-5 py-3">
          <button type="button" className="gc-btn" autoFocus={deleting || readOnly} disabled={submitting}
            onClick={onClose}>{t(readOnly ? 'common.close' : 'common.cancel')}</button>
          {!readOnly && <button type="submit" className={deleting ? 'gc-btn text-today' : 'gc-btn-primary min-w-24'} disabled={!canSave}>
            {t(deleting ? 'common.delete' : 'tasks.saveTask')}
          </button>}
        </footer>
      </form>
    </div>
  )
}

function TaskField({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[1.25rem_minmax(0,1fr)] items-start gap-2.5">
      <Icon className="mt-2 h-4 w-4 text-muted" aria-hidden="true" />
      {children}
    </div>
  )
}
