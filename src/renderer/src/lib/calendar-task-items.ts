import { DateTime } from 'luxon'
import type { ExpandedOccurrence } from '@shared/event-model'
import type { CalDavTask, CalDavTaskList } from '@shared/task-model'

export interface CalendarTaskItem extends ExpandedOccurrence {
  task: CalDavTask
  taskServerId: string
}

export function isCalendarTask(item: ExpandedOccurrence): item is CalendarTaskItem {
  return 'task' in item
}

/** Lay out a task on its deadline using the calendar's date and time grid. */
export function calendarTaskItems(serverId: string, lists: CalDavTaskList[], untitled: string): CalendarTaskItem[] {
  return lists.flatMap((list) => list.tasks.flatMap((task) => {
    if (!task.dueDate) return []
    const start = task.dueTime
      ? DateTime.fromISO(`${task.dueDate}T${task.dueTime}`)
      : DateTime.fromISO(task.dueDate, { zone: 'utc' })
    if (!start.isValid) return []
    const id = `task:${serverId}:${task.id}`
    const startUtc = start.toUTC().toISO()!
    const endUtc = task.dueTime ? start.plus({ seconds: 30 }).toUTC().toISO()! : startUtc
    return [{
      task, taskServerId: serverId, id, eventId: id, calendarId: list.id,
      title: task.title || untitled, color: list.color, startUtc, endUtc, originalStartUtc: startUtc,
      tzid: start.zoneName ?? 'UTC', allDay: !task.dueTime, isRecurring: false, isException: false
    }]
  }))
}
