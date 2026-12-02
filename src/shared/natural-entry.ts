/**
 * English dates, times and repeats typed into a new event’s title.
 * The editor uses the recognized schedule and keeps the rest as the title.
 */
import { DateTime } from 'luxon'
import { startOfWeek } from './week-start'

export type EntryWeekday = 'MO' | 'TU' | 'WE' | 'TH' | 'FR' | 'SA' | 'SU'

/** Indexed by Luxon weekday - 1. */
export const ENTRY_WEEKDAYS: readonly EntryWeekday[] = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']

export type EntryRepeat =
  | { kind: 'daily' | 'monthly' | 'yearly' }
  | { kind: 'weekly'; byDay?: EntryWeekday }

export interface ParsedEntry {
  /** The title with what was recognised taken out. Never empty. */
  title: string
  /** yyyy-MM-dd. */
  date?: string
  /** HH:mm, 24-hour. */
  start?: string
  /** HH:mm; earlier than `start` means the next day ("22h-1h"). */
  end?: string
  durationMinutes?: number
  allDay?: boolean
  repeat?: EntryRepeat
  /** The phrases recognised, as typed, in the order they appear. */
  matched: string[]
}

export interface EntryContext {
  /** The day a relative date or a year left out is counted from. */
  today: DateTime
  /** For "next week" (0 Sunday, 1 Monday, 6 Saturday). */
  firstDayOfWeek: number
}

// ─── Pattern pieces (matched against the lower-cased title) ──────────────────

const S = '\\s+'
const O = '\\s*'
const PERIOD_WORDS = 'morning|afternoon|evening|night'
const period = (name: string): string => `(?<${name}>${PERIOD_WORDS})`
const EN_WEEKDAY = 'monday|tuesday|wednesday|thursday|friday|saturday|sunday'
const EN_MONTH =
  'january|february|march|april|may|june|july|august|september|october|november|december|' +
  'jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec'
/** One clock time: hour, optional separator + minutes, optional am/pm or period word. */
const clock = (p: string): string =>
  `(?<${p}h>\\d{1,2})` +
  `(?:(?<${p}sep>:|h)(?<${p}min>\\d{2})?)?` +
  `(?:${O}(?<${p}mer>a\\.?m\\.?|p\\.?m\\.?|${PERIOD_WORDS}))?`

/** A word or number may not continue on either side of a match. */
const pattern = (source: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${source})(?![\\p{L}\\p{N}])`, 'gu')

const DURATION = pattern(
  `for${S}(?<h>\\d{1,2})(?:[.,](?<tenth>\\d))?${O}(?:hours?|hrs?|h)` +
    `(?:${O}(?<m>\\d{1,2})(?:${O}(?:minutes?|mins?|m))?)?` +
    `|for${S}(?<mm>\\d{1,3})${O}(?:minutes?|mins?)`
)
const DATE_SLASH = pattern(`(?:on${S})?(?<d>\\d{1,2})\\/(?<m>\\d{1,2})(?:\\/(?<y>\\d{4}|\\d{2}))?`)
const DATE_EN_MONTH_FIRST = pattern(
  `(?:on${S})?(?<mon>${EN_MONTH})\\.?${S}(?<d>\\d{1,2})(?:st|nd|rd|th)?(?:,?${S}(?<y>\\d{4}))?`
)
const DATE_EN_DAY_FIRST = pattern(
  `(?:on${S})?(?:the${S})?(?<d>\\d{1,2})(?:st|nd|rd|th)?${S}(?:of${S})?(?<mon>${EN_MONTH})\\.?(?:,?${S}(?<y>\\d{4}))?`
)

const REPEAT_EVERY_WEEKDAY = pattern(`(?:every|each)${S}(?<en>${EN_WEEKDAY})s?`)
const REPEAT_DAILY = pattern(`(?:every|each)${S}day|daily`)
const REPEAT_WEEKLY = pattern(`(?:every|each)${S}week|weekly`)
const REPEAT_MONTHLY = pattern(`(?:every|each)${S}month|monthly`)
const REPEAT_YEARLY = pattern(`(?:every|each)${S}year|yearly|annually`)

const RELATIVE_DAY = pattern(
  `(?:${period('p1')}${S})?(?<rel>today|tonight|tomorrow|(?:the${S})?day${S}after${S}tomorrow)` +
    `(?:${S}${period('p2')})?|in${S}(?<n>\\d{1,2})${S}days?`
)
const EN_WEEKDAY_RE = pattern(
  `(?:(?<mod>next|this|coming|on)${S})?(?<wd>${EN_WEEKDAY})(?:${S}(?<nw>next${S}week))?` +
    `(?:${S}(?<p2>morning|afternoon|evening|night))?`
)

const TIME_RANGE = pattern(
  `(?:(?:from|at)${S})?${clock('a')}${O}(?:-|–|—|to|until|till)${O}${clock('b')}`
)
const TIME = pattern(`(?:(?<at>at|@)${O})?${clock('a')}`)
const NOON = pattern(`(?:at${S})?(?:noon|midday)`)
const ALL_DAY = pattern(`all${O}-?${O}day`)

// ─── Values ──────────────────────────────────────────────────────────────────

type Period = 'morning' | 'noon' | 'afternoon' | 'evening' | 'night'

// A meal implies which side of noon a bare hour falls on.
const MEAL_PERIOD: Array<[RegExp, Period]> = [
  [/breakfast/u, 'morning'],
  [/lunch/u, 'noon'],
  [/dinner|supper/u, 'evening']
]

function periodOf(word: string | undefined): Period | undefined {
  return word === 'morning' || word === 'afternoon' || word === 'evening' || word === 'night' ? word : undefined
}

function enWeekdayOf(word: string): number {
  return EN_WEEKDAY.split('|').indexOf(word) + 1
}

const EN_MONTH_NUMBERS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12
}

function enMonthOf(word: string): number {
  return EN_MONTH_NUMBERS[word.slice(0, word === 'sept' ? 4 : 3)]
}

interface Clock {
  hour: number
  minute: number
  /** am/pm or a period word was given with it. */
  meridiem?: 'am' | 'pm' | Period
  /** Written with a separator ("3h", "3:00"). */
  separated: boolean
  /** Written with a leading zero ("05:30"): a 24-hour clock, taken as is. */
  padded: boolean
}

function clockOf(groups: Record<string, string | undefined>, p: string): Clock | null {
  const rawHour = groups[`${p}h`]
  if (rawHour === undefined) return null
  const rawMinute = groups[`${p}min`]
  const minute = rawMinute === undefined ? 0 : Number(rawMinute)
  if (minute > 59) return null
  const mer = groups[`${p}mer`]?.replace(/\./g, '')
  return {
    hour: Number(rawHour),
    minute,
    meridiem: mer === undefined ? undefined : mer === 'am' || mer === 'pm' ? mer : periodOf(mer),
    separated: groups[`${p}sep`] !== undefined,
    padded: rawHour.length === 2 && rawHour.startsWith('0')
  }
}

/** The 24-hour hour a clock means, or null if it cannot be one. */
function resolveHour(c: Clock, context?: Period): number | null {
  const { hour } = c
  const mer = c.meridiem ?? context
  if (mer === 'am' || mer === 'pm') {
    if (hour < 1 || hour > 12) return null
    return (hour % 12) + (mer === 'pm' ? 12 : 0)
  }
  if (hour > 23) return null
  switch (mer) {
    case 'morning':
      return hour
    case 'noon':
      return hour >= 1 && hour <= 4 ? hour + 12 : hour
    case 'afternoon':
    case 'evening':
      return hour >= 1 && hour < 12 ? hour + 12 : hour
    case 'night':
      return hour >= 6 && hour < 12 ? hour + 12 : hour === 12 ? 0 : hour
    default:
      // "Meeting 3h" is a meeting at three in the afternoon; a
      // leading zero ("03:00") is a 24-hour clock read as written.
      return !c.padded && hour >= 1 && hour <= 6 ? hour + 12 : hour
  }
}

const hhmm = (hour: number, minute: number): string =>
  `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`

/** The date given by day and month, in `year` - or, with none given, the next one from today. */
function solarDate(today: DateTime, day: number, month: number, year?: number): DateTime | null {
  if (year !== undefined) {
    const d = DateTime.fromObject({ year: year < 100 ? 2000 + year : year, month, day })
    return d.isValid ? d : null
  }
  for (const y of [today.year, today.year + 1]) {
    const d = DateTime.fromObject({ year: y, month, day })
    if (d.isValid && d >= today.startOf('day')) return d
  }
  // February 29th in a year without one: the next leap year's.
  for (let y = today.year + 2; y <= today.year + 8; y++) {
    const d = DateTime.fromObject({ year: y, month, day })
    if (d.isValid) return d
  }
  return null
}

/** This weekday from today on (today counts). */
function upcomingWeekday(today: DateTime, weekday: number): DateTime {
  return today.plus({ days: (weekday - today.weekday + 7) % 7 })
}

/** This weekday in next week, by the week start the user chose. */
function weekdayNextWeek(today: DateTime, weekday: number, firstDayOfWeek: number): DateTime {
  const next = startOfWeek(today, firstDayOfWeek).plus({ weeks: 1 })
  return next.plus({ days: (weekday - next.weekday + 7) % 7 })
}

// ─── Scanning ────────────────────────────────────────────────────────────────

/**
 * The title, lower-cased (character for character, so positions line up with
 * the original), with what has been recognised blanked out so that no later
 * pattern can match it again.
 */
class Scanner {
  readonly spans: Array<[number, number]> = []
  /** The whole title lower-cased, nothing blanked. */
  readonly lower: string
  private work: string

  constructor(readonly text: string) {
    let lower = ''
    for (const ch of text) {
      const l = ch.toLowerCase()
      lower += l.length === ch.length ? l : ch
    }
    this.lower = lower
    this.work = lower
  }

  /** Each match of `re` not yet taken; `accept` returns false to leave it for other patterns. */
  scan(re: RegExp, accept: (groups: Record<string, string | undefined>, at: number, raw: string) => boolean): void {
    re.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = re.exec(this.work)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex++
        continue
      }
      const start = m.index
      const end = start + m[0].length
      if (accept(m.groups ?? {}, start, this.text.slice(start, end))) {
        this.spans.push([start, end])
        this.work = this.work.slice(0, start) + '\u0000'.repeat(end - start) + this.work.slice(end)
      }
    }
  }

  /** The title without what was taken, tidied. */
  rest(): string {
    let out = ''
    for (let i = 0; i < this.text.length; i++) out += this.work[i] === '\u0000' ? ' ' : this.text[i]
    out = out.replace(/\s+/g, ' ').trim()
    // Words that only led into what was taken out ("at", "on").
    const dangling = /(?:^|\s)(?:at|on|from|in|@|[-–—,;:])$/iu
    for (let guard = 0; guard < 4 && dangling.test(out); guard++) out = out.replace(dangling, '').trim()
    return out.replace(/^[\s,;:\-–—@]+|[\s,;:\-–—@]+$/gu, '').trim()
  }

  matched(): string[] {
    return [...this.spans].sort((a, b) => a[0] - b[0]).map(([s, e]) => this.text.slice(s, e).trim())
  }
}

/** What has been recognised so far. */
interface Found {
  /** By strength: explicit (3) beats relative (2) beats a weekday (1). */
  date?: { value: DateTime; strength: number }
  weekday?: number
  /** "Tomorrow evening" determines how a bare hour later on is read. */
  dayPeriod?: Period
  /** The clock typed, read once the day words are known. */
  time?: { a: Clock; b?: Clock } | 'noon'
  durationMinutes?: number
  allDay?: boolean
  repeat?: EntryRepeat
}

/** For a bare end hour ("22h-1h", "2h-4h"): whichever of h and h+12 comes soonest after the start. */
function soonestAfter(startMinutes: number, end: Clock): number {
  const candidates = end.hour < 12 ? [end.hour, end.hour + 12] : [end.hour % 24]
  const wait = (h: number): number => (h * 60 + end.minute - startMinutes + 1440 - 1) % 1440
  return candidates.reduce((best, h) => (wait(h) < wait(best) ? h : best))
}

/** The start (and end) a typed time or range means, given the part of the day it is in. */
function readClocks(a: Clock, b: Clock | undefined, dayPeriod: Period | undefined): { start?: string; end?: string } {
  if (!b) {
    const hour = resolveHour(a, dayPeriod)
    return hour === null ? {} : { start: hhmm(hour, a.minute) }
  }
  // "3-5pm": the start takes the end's am/pm - unless that puts it after the end ("11-1pm").
  const inherited = !a.meridiem && b.meridiem ? { ...a, meridiem: b.meridiem } : a
  let startHour = resolveHour(inherited, dayPeriod)
  if (startHour === null) return {}
  const bare = !b.meridiem && !dayPeriod && !b.padded && b.hour <= 12
  let endHour = bare ? soonestAfter(startHour * 60 + a.minute, b) : resolveHour(b, dayPeriod)
  if (endHour === null) return {}
  if (inherited !== a && startHour * 60 + a.minute > endHour * 60 + b.minute) {
    startHour = resolveHour(a, dayPeriod)
    if (startHour === null) return {}
    if (bare) endHour = soonestAfter(startHour * 60 + a.minute, b)
  }
  return { start: hhmm(startHour, a.minute), end: hhmm(endHour, b.minute) }
}

/**
 * What the title says about when the event is, or null when it says nothing
 * (or nothing would be left of it once that was taken out).
 */
export function parseEntry(rawTitle: string, context: EntryContext): ParsedEntry | null {
  const text = rawTitle.normalize('NFC')
  const today = context.today.startOf('day')
  const scan = new Scanner(text)
  const f: Found = {}

  const setDate = (value: DateTime | null, strength: number): boolean => {
    if (!value) return false
    if (!f.date || strength > f.date.strength) f.date = { value, strength }
    return true
  }

  scan.scan(DURATION, (g) => {
    const minutes =
      g.mm !== undefined ? Number(g.mm) : Number(g.h) * 60 + (g.tenth ? Number(g.tenth) * 6 : 0) + (g.m ? Number(g.m) : 0)
    if (minutes <= 0 || minutes > 24 * 60) return false
    f.durationMinutes = minutes
    return true
  })

  const year = (y: string | undefined): number | undefined => (y ? Number(y) : undefined)
  scan.scan(DATE_SLASH, (g) => setDate(solarDate(today, Number(g.d), Number(g.m), year(g.y)), 3))
  scan.scan(DATE_EN_MONTH_FIRST, (g) => setDate(solarDate(today, Number(g.d), enMonthOf(g.mon!), year(g.y)), 3))
  scan.scan(DATE_EN_DAY_FIRST, (g) => setDate(solarDate(today, Number(g.d), enMonthOf(g.mon!), year(g.y)), 3))

  // Read times before day words so a period word next to a time belongs to the time.
  scan.scan(TIME_RANGE, (g) => {
    if (f.time) return false
    const a = clockOf(g, 'a')
    const b = clockOf(g, 'b')
    // "Room 3-5" is not a time; "3-5pm" and "15h-17h" are.
    if (!a || !b || !(a.separated || a.meridiem || b.separated || b.meridiem)) return false
    if (resolveHour(a) === null || resolveHour(b) === null) return false
    f.time = { a, b }
    return true
  })
  scan.scan(TIME, (g) => {
    if (f.time) return false
    const a = clockOf(g, 'a')
    if (!a || !(a.separated || a.meridiem || g.at) || resolveHour(a) === null) return false
    f.time = { a }
    return true
  })
  scan.scan(NOON, () => {
    if (f.time) return false
    f.time = 'noon'
    return true
  })

  scan.scan(REPEAT_EVERY_WEEKDAY, (g) => {
    const wd = enWeekdayOf(g.en!)
    if (!wd || f.repeat) return false
    f.weekday = wd
    setDate(upcomingWeekday(today, wd), 1)
    f.repeat = { kind: 'weekly', byDay: ENTRY_WEEKDAYS[wd - 1] }
    return true
  })
  const takeRepeat = (repeat: EntryRepeat) => (): boolean => {
    if (f.repeat) return false
    f.repeat = repeat
    return true
  }
  scan.scan(REPEAT_DAILY, takeRepeat({ kind: 'daily' }))
  scan.scan(REPEAT_WEEKLY, takeRepeat({ kind: 'weekly' }))
  scan.scan(REPEAT_MONTHLY, takeRepeat({ kind: 'monthly' }))
  scan.scan(REPEAT_YEARLY, takeRepeat({ kind: 'yearly' }))

  scan.scan(RELATIVE_DAY, (g) => {
    if (g.n !== undefined) return Number(g.n) > 0 && setDate(today.plus({ days: Number(g.n) }), 2)
    const rel = g.rel!
    const days = /after/.test(rel) ? 2 : rel === 'tomorrow' ? 1 : 0
    f.dayPeriod = periodOf(g.p1 ?? g.p2) ?? (rel === 'tonight' ? 'evening' : f.dayPeriod)
    return setDate(today.plus({ days }), 2)
  })

  scan.scan(EN_WEEKDAY_RE, (g) => {
    const wd = enWeekdayOf(g.wd!)
    const nextWeek = g.mod === 'next' || g.nw !== undefined
    f.weekday = f.weekday ?? wd
    f.dayPeriod = periodOf(g.p2) ?? f.dayPeriod
    return setDate(nextWeek ? weekdayNextWeek(today, wd, context.firstDayOfWeek) : upcomingWeekday(today, wd), 1)
  })

  scan.scan(ALL_DAY, () => {
    f.allDay = true
    return true
  })

  if (scan.spans.length === 0) return null
  const title = scan.rest()
  if (!title) return null

  const dayPeriod = f.dayPeriod ?? MEAL_PERIOD.find(([re]) => re.test(scan.lower))?.[1]
  const clocks = f.time === 'noon' ? { start: '12:00' } : f.time ? readClocks(f.time.a, f.time.b, dayPeriod) : {}

  const out: ParsedEntry = { title, matched: scan.matched() }
  if (f.date) out.date = f.date.value.toISODate()!
  if (clocks.start) out.start = clocks.start
  if (clocks.end) out.end = clocks.end
  if (f.durationMinutes !== undefined && !clocks.end) out.durationMinutes = f.durationMinutes
  if (f.allDay && !clocks.start) out.allDay = true
  if (f.repeat) {
    // A weekday next to "weekly" sets the day of the series.
    out.repeat =
      f.repeat.kind === 'weekly' && !f.repeat.byDay && f.weekday
        ? { kind: 'weekly', byDay: ENTRY_WEEKDAYS[f.weekday - 1] }
        : f.repeat
  }
  return out
}

// ─── Applying it to the editor's slot ────────────────────────────────────────

/** The part of the editor's form a title can set. Dates yyyy-MM-dd, times HH:mm. */
export interface EntrySlot {
  allDay: boolean
  startDate: string
  startTime: string
  endDate: string
  endTime: string
}

/**
 * `slot` with what the title said put into it. Whatever the title left out
 * stays as it was: a time alone keeps the day clicked, a day alone keeps the
 * hour, and an event keeps its length unless an end or a length was given.
 * An all-day slot has no length to keep, so a time typed onto one makes an
 * event of `defaultEventMinutes` (the length new events are set to have).
 * Clock arithmetic is on the wall clock, so "3pm" stays 3pm across a change of
 * the clocks.
 */
export function applyEntry(slot: EntrySlot, entry: ParsedEntry, defaultEventMinutes = 60): EntrySlot {
  const wall = (date: string, time: string): DateTime => DateTime.fromISO(`${date}T${time}`, { zone: 'utc' })
  const baseStart = wall(slot.startDate, slot.startTime)
  const baseEnd = wall(slot.endDate, slot.endTime)
  const length =
    !slot.allDay && baseEnd.isValid && baseEnd > baseStart ? baseEnd.diff(baseStart, 'minutes').minutes : defaultEventMinutes
  const spanDays = Math.max(
    0,
    Math.round(DateTime.fromISO(slot.endDate, { zone: 'utc' }).diff(DateTime.fromISO(slot.startDate, { zone: 'utc' }), 'days').days) || 0
  )
  const startDate = entry.date ?? slot.startDate
  const timed = (start: DateTime, end: DateTime): EntrySlot => ({
    allDay: false,
    startDate: start.toISODate()!,
    startTime: start.toFormat('HH:mm'),
    endDate: end.toISODate()!,
    endTime: end.toFormat('HH:mm')
  })


  if (entry.start) {
    const start = wall(startDate, entry.start)
    let end = entry.end ? wall(startDate, entry.end) : start.plus({ minutes: entry.durationMinutes ?? length })
    if (end <= start) end = end.plus({ days: 1 })
    return timed(start, end)
  }

  const endDate = DateTime.fromISO(startDate, { zone: 'utc' }).plus({ days: spanDays }).toISODate()!
  if (entry.allDay) return { ...slot, allDay: true, startDate, endDate }
  if (entry.durationMinutes && !slot.allDay) {
    const start = wall(startDate, slot.startTime)
    return timed(start, start.plus({ minutes: entry.durationMinutes }))
  }
  return { ...slot, startDate, endDate }
}
