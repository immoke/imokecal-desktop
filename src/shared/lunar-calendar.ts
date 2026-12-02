import { Lunar, Solar } from 'lunar-javascript'
import type { LunarRecurrenceSpec } from './event-model'
const chineseDates = new Map<string, ReturnType<ReturnType<typeof Solar.fromYmd>['getLunar']>>()

function toChineseLunar(day: number, month: number, year: number) {
  const key = `${year}-${month}-${day}`
  const cached = chineseDates.get(key)
  if (cached) return cached
  const date = Solar.fromYmd(year, month, day).getLunar()
  if (chineseDates.size >= 4096) chineseDates.clear()
  chineseDates.set(key, date)
  return date
}

export function chineseLunarLabel(day: number, month: number, year: number, full = false) {
  const lunar = toChineseLunar(day, month, year)
  const lunarMonth = `${lunar.getMonthInChinese()}月`
  const lunarDay = lunar.getDayInChinese()
  const solarTerm = lunar.getJieQi()
  const date = `农历${lunar.getYearInGanZhi()}年${lunarMonth}${lunarDay}`
  return {
    label: solarTerm || (full ? lunarMonth + lunarDay : lunar.getDay() === 1 ? lunarMonth : lunarDay),
    title: solarTerm ? `${solarTerm} · ${date}` : date
  }
}

export function lunarRuleForDate(day: number, month: number, year: number): LunarRecurrenceSpec {
  const lunar = toChineseLunar(day, month, year)
  return { day: lunar.getDay(), month: Math.abs(lunar.getMonth()), leap: lunar.getMonth() < 0, calendar: 'chinese' }
}

function chineseLunarToSolar(day: number, month: number, year: number, leap = false) {
  try {
    const date = Lunar.fromYmd(year, leap ? -month : month, day).getSolar()
    return { day: date.getDay(), month: date.getMonth(), year: date.getYear() }
  } catch {
    // The date does not exist, e.g. a leap month in a year without one.
    return null
  }
}

const lunarOccurrenceCache = new Map<string, string | null>()

function toIsoDate(d: { day: number; month: number; year: number }): string {
  const mm = String(d.month).padStart(2, '0')
  const dd = String(d.day).padStart(2, '0')
  return `${d.year}-${mm}-${dd}`
}

/**
 * Resolve a yearly lunar anniversary spec to its Gregorian date in `gregorianYear`.
 * Returns an ISO date string (YYYY-MM-DD) or null when it cannot be placed in
 * that year.
 *
 * Fallbacks:
 * - a leap-month anniversary in a year that has no such leap month falls back to
 *   the ordinary month;
 * - a day-30 anniversary in a 29-day lunar month falls back to day 29.
 *
 * Note: anniversaries in lunar months 11-12 straddle the Gregorian new year and
 * may occasionally land twice or skip a year across consecutive Gregorian years.
 */
export function resolveCalendarLunarOccurrence(
  spec: LunarRecurrenceSpec,
  gregorianYear: number
): string | null {
  const key = `${spec.day}-${spec.month}-${spec.leap ? 1 : 0}@${gregorianYear}`
  const cached = lunarOccurrenceCache.get(key)
  if (cached !== undefined) return cached

  const candidates: Array<{ day: number; month: number; leap: boolean }> = [
    { day: spec.day, month: spec.month, leap: spec.leap }
  ]
  if (spec.leap) {
    candidates.push({ day: spec.day, month: spec.month, leap: false })
  }
  if (spec.day === 30) {
    candidates.push({ day: 29, month: spec.month, leap: spec.leap })
    if (spec.leap) candidates.push({ day: 29, month: spec.month, leap: false })
  }

  let result: string | null = null
  outer: for (const lunarYear of [gregorianYear, gregorianYear - 1]) {
    for (const c of candidates) {
      const solar = chineseLunarToSolar(c.day, c.month, lunarYear, c.leap)
      if (solar && solar.year === gregorianYear) {
        result = toIsoDate(solar)
        break outer
      }
    }
  }

  if (lunarOccurrenceCache.size >= 4096) lunarOccurrenceCache.clear()
  lunarOccurrenceCache.set(key, result)
  return result
}

/**
 * The next `count` dates (YYYY-MM-DD) of a yearly lunar anniversary, from
 * `fromIsoDate` on, that day included: what is still to come, not this year's
 * date once it has gone by.
 */
export function nextCalendarLunarOccurrences(
  spec: LunarRecurrenceSpec,
  fromIsoDate: string,
  count: number
): string[] {
  const out: string[] = []
  const firstYear = Number(fromIsoDate.slice(0, 4))
  // Each year has at most one date, and one that cannot place the date is
  // skipped (see resolveLunarOccurrence), so a few years past `count` is enough.
  for (let year = firstYear; out.length < count && year <= firstYear + count + 2; year++) {
    const iso = resolveCalendarLunarOccurrence(spec, year)
    if (iso && iso >= fromIsoDate) out.push(iso)
  }
  return out
}

/** A compact numeric date for the English UI and screenshot layouts. */
export function englishLunarLabel(day: number, month: number, year: number, full = false): string {
  const lunar = lunarRuleForDate(day, month, year)
  return full || lunar.day === 1 ? `${lunar.day}/${lunar.month}${lunar.leap ? '*' : ''}` : String(lunar.day)
}
