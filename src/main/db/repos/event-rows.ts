import type { CalendarEvent, EventException, LunarRecurrenceSpec } from '@shared/event-model'
import { parseRemindersJson } from '@shared/reminders'

/** A row of `events`, as `SELECT *` reads it. */
export interface EventRow {
  id: string
  calendar_id: string
  provider_event_id: string | null
  uid: string
  title: string
  notes: string | null
  location: string | null
  dtstart_utc: string
  dtend_utc: string
  tzid: string
  all_day: number
  rrule: string | null
  rdate: string | null
  exdate: string | null
  lunar_rule: string | null
  lunar_source_event_id: string | null
  color: string | null
  meeting_url: string | null
  reminders: string | null
  etag: string | null
  dirty: number
  has_conflict: number
  is_deleted: number
  /** 1 once the guest list has been read from the provider (migration 016). */
  attendees_synced: number
  /** A reply to an invitation waiting to be sent. */
  rsvp_pending: string | null
  /** The calendar the event was moved out of here, until the move reaches the provider. */
  moved_from_calendar_id: string | null
  /** 1 when a conflict was resolved as "keep mine": the next push goes without
   *  If-Match, over whatever the provider has now (migration 023). */
  keep_mine: number
  /** The date of someone else's series this event stands for, when that
   *  series is not here (a CalDAV invitation to some of its dates, migration 025). */
  recurrence_id: string | null
  /** The id this event's create goes out with until the provider has it
   *  (migration 028; see assignCreateId). */
  create_id: string | null
  created_at: string
  updated_at: string
}

function parseLunarRule(raw: string | null): LunarRecurrenceSpec | undefined {
  if (!raw) return undefined
  try {
    const parsed = JSON.parse(raw)
    if (
      parsed &&
      typeof parsed.day === 'number' &&
      typeof parsed.month === 'number' &&
      typeof parsed.leap === 'boolean'
    ) {
      return {
        day: parsed.day,
        month: parsed.month,
        leap: parsed.leap,
        ...(parsed.calendar === 'chinese' ? { calendar: 'chinese' as const } : {})
      }
    }
  } catch {
    // Ignore malformed spec
  }
  return undefined
}

export interface ExceptionRow {
  id: string
  master_event_id: string
  original_start_utc: string
  is_cancelled: number
  title: string | null
  notes: string | null
  location: string | null
  dtstart_utc: string | null
  dtend_utc: string | null
  tzid: string | null
  all_day: number | null
  color: string | null
  dirty: number
  etag: string | null
  provider_instance_id: string | null
  created_at: string
  updated_at: string
}

export function mapRowToEvent(row: EventRow): CalendarEvent {
  return {
    providerEventId: row.provider_event_id ?? undefined,
    id: row.id,
    calendarId: row.calendar_id,
    uid: row.uid,
    title: row.title,
    notes: row.notes || undefined,
    location: row.location || undefined,
    dtStartUtc: row.dtstart_utc,
    dtEndUtc: row.dtend_utc,
    tzid: row.tzid,
    allDay: row.all_day === 1,
    rrule: row.rrule || undefined,
    rdate: row.rdate || undefined,
    exdate: row.exdate || undefined,
    lunarRule: parseLunarRule(row.lunar_rule),
    lunarSourceEventId: row.lunar_source_event_id || undefined,
    color: row.color || undefined,
    meetingUrl: row.meeting_url || undefined,
    reminders: parseRemindersJson(row.reminders),
    etag: row.etag || undefined,
    dirty: row.dirty === 1,
    hasConflict: row.has_conflict === 1,
    isDeleted: row.is_deleted === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}

export function mapRowToException(row: ExceptionRow): EventException {
  return {
    id: row.id,
    masterEventId: row.master_event_id,
    originalStartUtc: row.original_start_utc,
    isCancelled: row.is_cancelled === 1,
    title: row.title || undefined,
    // NULL is the series' text; '' is none, removed from this occurrence alone.
    notes: row.notes ?? undefined,
    location: row.location ?? undefined,
    dtStartUtc: row.dtstart_utc || undefined,
    dtEndUtc: row.dtend_utc || undefined,
    tzid: row.tzid || undefined,
    // NULL means "inherit the master's all-day flag".
    allDay: row.all_day === null ? undefined : row.all_day === 1,
    color: row.color || undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  }
}
