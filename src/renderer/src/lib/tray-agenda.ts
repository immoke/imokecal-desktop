import { DateTime } from 'luxon'
import type { ExpandedOccurrence } from '@shared/event-model'
import { isCalendarTask } from './calendar-task-items'

interface AgendaRow {
  item: ExpandedOccurrence
  continues: boolean
}

/** Use local dates for timed events and the stored dates for all-day events. */
export function trayAgendaDays(items: ExpandedOccurrence[], first: DateTime): Map<string, AgendaRow[]> {
  const days = new Map<string, AgendaRow[]>()
  for (let offset = 0; offset < 7; offset++) {
    days.set(first.plus({ days: offset }).toISODate()!, [])
  }

  for (const item of items) {
    const from = DateTime.fromISO(item.startUtc)
    const end = DateTime.fromISO(item.endUtc)
    if (!from.isValid || !end.isValid) continue
    const startDate = item.allDay ? item.startUtc.slice(0, 10) : from.toISODate()!
    const endDate = item.allDay ? item.endUtc.slice(0, 10) : (end > from ? end.minus(1) : end).toISODate()!
    for (const [date, rows] of days) {
      if (date >= startDate && date <= endDate) rows.push({ item, continues: date !== startDate })
    }
  }

  for (const [date, rows] of days) {
    if (rows.length === 0) {
      days.delete(date)
      continue
    }
    rows.sort((a, b) => Number(b.item.allDay) - Number(a.item.allDay) ||
      Number(b.continues) - Number(a.continues) ||
      a.item.startUtc.localeCompare(b.item.startUtc) ||
      Number(isCalendarTask(a.item)) - Number(isCalendarTask(b.item)) ||
      a.item.title.localeCompare(b.item.title))
  }
  return days
}
