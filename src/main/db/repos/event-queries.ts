import type { ISqliteDatabase } from '../sqlite-driver'
import { type Attendee, type CalendarEvent, type EventException, type EventSearchResult, type ExpandedOccurrence } from '@shared/event-model'
import type { TitleSample } from '@shared/title-suggestions'
import type { LocationSample } from '@shared/location-suggestions'
import { parseRemindersJson, type EventReminder } from '@shared/reminders'
import { expandOccurrences } from '@shared/expand-occurrences'
import { nearestOccurrence } from '@shared/nearest-occurrence'
import { CALENDAR_MAX_OCCURRENCES, calendarExpansionBudget, type ExpansionBudget } from '@shared/bounded-rrule'
import { log } from '../../log'
import { RETIRED_HOLIDAY_CALENDARS } from './calendars-repo'
import { MISSING_CALDAV_CALENDARS } from './sync-state-repo'
import { mapRowToEvent, mapRowToException, type EventRow, type ExceptionRow } from './event-rows'

/** Calendars whose series have filled a query's share of dates (see
 *  CALENDAR_MAX_OCCURRENCES) since the app started: logged once each, as the
 *  same views are queried again and again. */
const cappedCalendars = new Set<string>()

function reportCappedCalendar(calendarId: string): void {
  if (cappedCalendars.has(calendarId)) return
  cappedCalendars.add(calendarId)
  log(
    'warn',
    `Calendar ${calendarId} has more than ${CALENDAR_MAX_OCCURRENCES} repeating dates in one view; the rest of its series are not shown`
  )
}

/** Read queries shared by the mutation repository and its callers. */
export class EventQueries {
  constructor(protected readonly db: ISqliteDatabase) {}

  protected getAttendeesForEvent(eventId: string): Attendee[] {
    try {
      const rows = this.db
        .prepare(
          'SELECT email, display_name, response_status, is_organizer, is_self, role FROM attendees WHERE event_id = ?'
        )
        .all<{
          email: string
          display_name: string | null
          response_status: Attendee['responseStatus']
          is_organizer: number
          is_self: number
          role: Attendee['role'] | null
        }>(eventId)

      return rows.map((r) => ({
        email: r.email,
        displayName: r.display_name || undefined,
        responseStatus: r.response_status,
        isOrganizer: r.is_organizer === 1,
        isSelf: r.is_self === 1,
        role: r.role || undefined
      }))
    } catch {
      return []
    }
  }

  /** The guest lists of several events, by event id. */
  protected getAttendeesForEvents(eventIds: string[]): Map<string, Attendee[]> {
    const byEvent = new Map<string, Attendee[]>()
    for (const ids of EventQueries.chunk(eventIds)) {
      const rows = this.db
        .prepare(
          `SELECT event_id, email, display_name, response_status, is_organizer, is_self, role
           FROM attendees WHERE event_id IN (${ids.map(() => '?').join(',')})`
        )
        .all<{
          event_id: string
          email: string
          display_name: string | null
          response_status: Attendee['responseStatus']
          is_organizer: number
          is_self: number
          role: Attendee['role'] | null
        }>(...ids)
      for (const r of rows) {
        const list = byEvent.get(r.event_id) ?? []
        list.push({
          email: r.email,
          displayName: r.display_name || undefined,
          responseStatus: r.response_status,
          isOrganizer: r.is_organizer === 1,
          isSelf: r.is_self === 1,
          role: r.role || undefined
        })
        byEvent.set(r.event_id, list)
      }
    }
    return byEvent
  }

  getEventById(id: string): { event: CalendarEvent; exceptions: EventException[] } | null {
    const row = this.db
      .prepare('SELECT * FROM events WHERE id = ? AND is_deleted = 0')
      .get<EventRow>(id)
    if (!row) {
      return null
    }

    const event = mapRowToEvent(row)
    event.attendees = this.getAttendeesForEvent(id)
    const exceptions = this.getExceptionsForEvent(id)
    return { event, exceptions }
  }

  getExceptionsForEvent(masterEventId: string): EventException[] {
    const rows = this.db
      .prepare('SELECT * FROM event_exceptions WHERE master_event_id = ? ORDER BY original_start_utc ASC')
      .all<ExceptionRow>(masterEventId)
    return rows.map(mapRowToException)
  }

  /** SQLite's default parameter ceiling is 999; stay well inside it. */
  private static readonly ID_CHUNK = 500

  private static chunk<T>(items: T[], size = EventQueries.ID_CHUNK): T[][] {
    const out: T[][] = []
    for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
    return out
  }

  /** All exceptions for the given masters, grouped by master id. */
  private getExceptionsForEvents(masterIds: string[]): Map<string, EventException[]> {
    const byMaster = new Map<string, EventException[]>()
    if (masterIds.length === 0) return byMaster

    for (const ids of EventQueries.chunk(masterIds)) {
      const placeholders = ids.map(() => '?').join(',')
      const rows = this.db
        .prepare(
          `SELECT * FROM event_exceptions
           WHERE master_event_id IN (${placeholders})
           ORDER BY original_start_utc ASC`
        )
        .all<ExceptionRow>(...ids)
      for (const row of rows) {
        const list = byMaster.get(row.master_event_id)
        if (list) list.push(mapRowToException(row))
        else byMaster.set(row.master_event_id, [mapRowToException(row)])
      }
    }
    return byMaster
  }

  /** Gregorian years already materialized, grouped by lunar master id. */
  private getMaterializedYearsFor(masterIds: string[]): Map<string, Set<number>> {
    const byMaster = new Map<string, Set<number>>()
    if (masterIds.length === 0) return byMaster

    for (const ids of EventQueries.chunk(masterIds)) {
      const placeholders = ids.map(() => '?').join(',')
      const rows = this.db
        .prepare(
          `SELECT lunar_source_event_id AS master_id, dtstart_utc
           FROM events
           WHERE lunar_source_event_id IN (${placeholders}) AND is_deleted = 0`
        )
        .all<{ master_id: string; dtstart_utc: string }>(...ids)
      for (const row of rows) {
        const year = Number(row.dtstart_utc.slice(0, 4))
        if (!Number.isFinite(year)) continue
        const set = byMaster.get(row.master_id)
        if (set) set.add(year)
        else byMaster.set(row.master_id, new Set([year]))
      }
    }
    return byMaster
  }

  queryEventsByRange(
    calendarIds: string[],
    startUtc: string,
    endUtc: string
  ): ExpandedOccurrence[] {
    if (calendarIds.length === 0) {
      return []
    }

    const placeholders = calendarIds.map(() => '?').join(',')

    // 1. Non-recurring events overlapping the range (includes materialized lunar instances)
    // 2. All RRULE masters for the calendars
    // 3. All lunar-recurring masters for the calendars
    const sql = `
      SELECT * FROM events
      WHERE calendar_id IN (${placeholders})
        AND is_deleted = 0
        AND calendar_id NOT IN (${MISSING_CALDAV_CALENDARS} UNION ALL ${RETIRED_HOLIDAY_CALENDARS})
        AND (
          (rrule IS NULL AND lunar_rule IS NULL AND dtstart_utc <= ? AND dtend_utc >= ?)
          -- A recurrence cannot produce an occurrence before its own DTSTART, so
          -- series starting after the window are skipped rather than loaded and
          -- expanded to nothing. (An UNTIL/COUNT bound lives inside the RRULE
          -- text and can't be filtered in SQL; expandOccurrences handles that.)
          OR (rrule IS NOT NULL AND dtstart_utc <= ?)
          OR (lunar_rule IS NOT NULL)
        )
    `

    const rows = this.db
      .prepare(sql)
      .all<EventRow>(...calendarIds, endUtc, startUtc, endUtc)

    const occurrences: ExpandedOccurrence[] = []

    // Exceptions and materialized-lunar years used to be fetched per master
    // inside the loop below. With a few hundred recurring series that is a few
    // hundred round trips for a view that may show a dozen occurrences - a plain
    // week query measured 201 prepared statements. Both are now loaded in one
    // query each and grouped in memory.
    const seriesIds = rows
      .filter((row) => row.rrule !== null || row.lunar_rule !== null)
      .map((row) => row.id)
    const exceptionsByMaster = this.getExceptionsForEvents(seriesIds)
    const lunarIds = rows.filter((row) => row.lunar_rule !== null).map((row) => row.id)
    const coveredYearsByMaster = this.getMaterializedYearsFor(lunarIds)
    const noExceptions: EventException[] = []
    // Each calendar has its own allowance for expanding its series, so a feed
    // full of costly rules can slow only itself - not freeze the app, and not
    // starve the user's own calendars of theirs.
    const budgets = new Map<string, ExpansionBudget>()

    for (const row of rows) {
      const event = mapRowToEvent(row)
      const exceptions = exceptionsByMaster.get(event.id) ?? noExceptions
      if (event.lunarRule) {
        const coveredYears = coveredYearsByMaster.get(event.id) ?? new Set<number>()
        occurrences.push(
          ...expandOccurrences(event, exceptions, startUtc, endUtc, coveredYears)
        )
        continue
      }
      let budget = budgets.get(event.calendarId)
      if (!budget) {
        budget = calendarExpansionBudget(startUtc, endUtc)
        budgets.set(event.calendarId, budget)
      }
      occurrences.push(...expandOccurrences(event, exceptions, startUtc, endUtc, undefined, budget))
    }
    for (const [calendarId, budget] of budgets) {
      if (budget.capped) reportCappedCalendar(calendarId)
    }

    // Sort chronologically by startUtc
    return occurrences.sort((a, b) => a.startUtc.localeCompare(b.startUtc))
  }

  /** Each event's own reminder list (undefined where it names none) and
   *  calendar, for the reminder scheduler. */
  getReminderSources(
    eventIds: string[]
  ): Map<string, { reminders: EventReminder[] | undefined; calendarId: string; declined: boolean }> {
    const out = new Map<string, { reminders: EventReminder[] | undefined; calendarId: string; declined: boolean }>()
    for (const ids of EventQueries.chunk([...new Set(eventIds)])) {
      const placeholders = ids.map(() => '?').join(',')
      const rows = this.db
        .prepare(
          `SELECT e.id, e.calendar_id, e.reminders,
             EXISTS (SELECT 1 FROM attendees a
                     WHERE a.event_id = e.id AND a.is_self = 1 AND a.response_status = 'declined') AS declined
           FROM events e WHERE e.id IN (${placeholders})`
        )
        .all<{ id: string; calendar_id: string; reminders: string | null; declined: number }>(...ids)
      for (const row of rows) {
        out.set(row.id, {
          reminders: parseRemindersJson(row.reminders),
          calendarId: row.calendar_id,
          declined: row.declined === 1
        })
      }
    }
    return out
  }

  /** Every distinct reminder list in use - events' own and calendars'
   *  defaults - so the scheduler can look far enough ahead. A handful of rows
   *  however many events there are. */
  listReminderListsInUse(): EventReminder[][] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT reminders AS list FROM events WHERE reminders IS NOT NULL AND is_deleted = 0
         UNION
         SELECT DISTINCT default_reminders AS list FROM calendars WHERE default_reminders IS NOT NULL`
      )
      .all<{ list: string }>()
    return rows.map((row) => parseRemindersJson(row.list) ?? [])
  }

  /** Gregorian years for which a lunar master already has a materialized instance. */
  protected getMaterializedYears(masterEventId: string): Set<number> {
    const rows = this.db
      .prepare(
        'SELECT dtstart_utc FROM events WHERE lunar_source_event_id = ? AND is_deleted = 0'
      )
      .all<{ dtstart_utc: string }>(masterEventId)
    const years = new Set<number>()
    for (const r of rows) {
      const year = Number(r.dtstart_utc.slice(0, 4))
      if (Number.isFinite(year)) years.add(year)
    }
    return years
  }

  /**
   * Events whose title, notes or location match, newest first. The full-text
   * index finds words by how they start, with diacritics folded ("cafe" finds
   * "Café"); LIKE adds matches inside a word ("ntist"), which the index cannot.
   *
   * A series is dated by its date nearest to now (`occurrence`), which the
   * result shows and opens: by its first date, a weekly meeting begun in 2023
   * opened in 2023 and ranked below every newer one-off, past the limit and
   * out of the list. Series are fetched apart from one-off events for that.
   */
  searchEvents(query: string, limit = 50, now = new Date()): EventSearchResult[] {
    const trimmed = query.trim()
    if (!trimmed) return []

    // `%` and `_` typed are themselves: "30%" used to match every text with a
    // "30" in it, and "a_b" any "a", one character, "b".
    const pattern = `%${trimmed.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
    const ftsQuery = trimmed
      .replace(/[^\w\sÀ-ỹ]/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => `"${w}"*`)
      .join(' ')

    const find = (kind: string): EventRow[] => {
      if (ftsQuery) {
        try {
          return this.db
            .prepare(
              `SELECT * FROM events
               WHERE is_deleted = 0 AND ${kind}
                 AND calendar_id NOT IN (${MISSING_CALDAV_CALENDARS} UNION ALL ${RETIRED_HOLIDAY_CALENDARS})
                 AND (rowid IN (SELECT rowid FROM events_fts WHERE events_fts MATCH ?)
                      OR title LIKE ? ESCAPE '\\' OR notes LIKE ? ESCAPE '\\' OR location LIKE ? ESCAPE '\\')
               ORDER BY dtstart_utc DESC LIMIT ?`
            )
            .all<EventRow>(ftsQuery, pattern, pattern, pattern, limit)
        } catch {
          // A query the index will not parse still gets the plain match below.
        }
      }
      return this.db
        .prepare(
          `SELECT * FROM events
           WHERE is_deleted = 0 AND ${kind}
             AND calendar_id NOT IN (${MISSING_CALDAV_CALENDARS} UNION ALL ${RETIRED_HOLIDAY_CALENDARS})
             AND (title LIKE ? ESCAPE '\\' OR notes LIKE ? ESCAPE '\\' OR location LIKE ? ESCAPE '\\')
           ORDER BY dtstart_utc DESC LIMIT ?`
        )
        .all<EventRow>(pattern, pattern, pattern, limit)
    }

    const oneOffs = find('rrule IS NULL AND lunar_rule IS NULL')
    const series = find('(rrule IS NOT NULL OR lunar_rule IS NOT NULL)')
    const exceptionsByMaster = this.getExceptionsForEvents(series.map((r) => r.id))
    const coveredYearsByMaster = this.getMaterializedYearsFor(
      series.filter((r) => r.lunar_rule !== null).map((r) => r.id)
    )

    const found: { result: EventSearchResult; when: string }[] = oneOffs.map((r) => ({
      result: mapRowToEvent(r),
      when: r.dtstart_utc
    }))
    for (const r of series) {
      const result: EventSearchResult = mapRowToEvent(r)
      const occurrence = nearestOccurrence(result, exceptionsByMaster.get(r.id) ?? [], now.getTime(), coveredYearsByMaster.get(r.id))
      if (occurrence) result.occurrence = occurrence
      found.push({ result, when: occurrence?.startUtc ?? r.dtstart_utc })
    }

    const results = found
      .sort((a, b) => b.when.localeCompare(a.when))
      .slice(0, limit)
      .map(({ result }) => result)
    // In one query, not one per result.
    const attendees = this.getAttendeesForEvents(results.map((r) => r.id))
    for (const result of results) result.attendees = attendees.get(result.id) ?? []
    return results
  }

  /**
   * Recent events flattened for the title autocomplete.
   *
   * Read-only calendars are left out: a suggestion carries the calendar to
   * create on, and nothing can be created on a holiday subscription.
   *
   * Recurring masters deliberately skip the date window. A weekly standup that
   * started two years ago is the single most relevant thing this list can
   * offer, and its `dtstart_utc` sits outside every window worth using -
   * filtering on it would hide exactly the habits the feature exists to learn.
   */
  listTitleSamples(windowStartUtc: string, windowEndUtc: string, limit = 1500): TitleSample[] {
    const rows = this.db
      .prepare(
        `SELECT e.title, e.calendar_id, e.dtstart_utc, e.dtend_utc, e.all_day, e.location, e.rrule
         FROM events e
         JOIN calendars c ON c.id = e.calendar_id
         WHERE e.is_deleted = 0
           AND c.is_read_only = 0
           AND c.id NOT IN (${MISSING_CALDAV_CALENDARS})
           AND TRIM(e.title) <> ''
           AND (e.rrule IS NOT NULL OR (e.dtstart_utc >= ? AND e.dtstart_utc <= ?))
         ORDER BY e.dtstart_utc DESC
         LIMIT ?`
      )
      .all<{
        title: string
        calendar_id: string
        dtstart_utc: string
        dtend_utc: string
        all_day: number
        location: string | null
        rrule: string | null
      }>(windowStartUtc, windowEndUtc, limit)

    return rows.map((r) => ({
      title: r.title,
      calendarId: r.calendar_id,
      startUtc: r.dtstart_utc,
      endUtc: r.dtend_utc,
      allDay: r.all_day === 1,
      location: r.location,
      rrule: r.rrule
    }))
  }

  /**
   * The places of recent events, for the Location field's autocomplete: every
   * event with one, newest first, the same way as the title samples above -
   * series whatever their start, and nothing from a read-only calendar, whose
   * places (a holiday feed's, a subscribed fixture list's) the user never
   * typed.
   */
  listLocationSamples(windowStartUtc: string, windowEndUtc: string, limit = 1500): LocationSample[] {
    const rows = this.db
      .prepare(
        `SELECT e.location, e.dtstart_utc, e.rrule
         FROM events e
         JOIN calendars c ON c.id = e.calendar_id
         WHERE e.is_deleted = 0
           AND c.is_read_only = 0
           AND c.id NOT IN (${MISSING_CALDAV_CALENDARS})
           AND TRIM(COALESCE(e.location, '')) <> ''
           AND (e.rrule IS NOT NULL OR (e.dtstart_utc >= ? AND e.dtstart_utc <= ?))
         ORDER BY e.dtstart_utc DESC
         LIMIT ?`
      )
      .all<{ location: string; dtstart_utc: string; rrule: string | null }>(windowStartUtc, windowEndUtc, limit)

    return rows.map((r) => ({ location: r.location, startUtc: r.dtstart_utc, rrule: r.rrule }))
  }

  /** Whether this profile holds any event at all (deleted ones aside). */
  hasAnyEvents(): boolean {
    return Boolean(this.db.prepare('SELECT 1 AS present FROM events WHERE is_deleted = 0 LIMIT 1').get())
  }

  queryEventsByCalendar(calendarId: string): CalendarEvent[] {
    const rows = this.db
      .prepare('SELECT * FROM events WHERE calendar_id = ? AND is_deleted = 0')
      .all<EventRow>(calendarId)
    return rows.map(mapRowToEvent)
  }
}
