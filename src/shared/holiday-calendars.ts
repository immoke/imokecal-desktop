import { DateTime } from 'luxon'
import type { CreateEventInput } from './event-model'

export const HOLIDAY_CALENDAR_META = {
  international: { name: 'International Holidays', color: '#529cca' }
} as const

export type HolidayCalendarType = keyof typeof HOLIDAY_CALENDAR_META

export function isGeneratedHolidayCalendar(type: string): type is HolidayCalendarType {
  return Object.hasOwn(HOLIDAY_CALENDAR_META, type)
}
export const CHINA_CALENDAR_URL = 'https://yangh9.github.io/ChinaCalendar/calendar.ics'
export const CHINA_OIL_CALENDAR_URL = 'https://raw.githubusercontent.com/immoke/china-oil-ics/main/china-oil.ics'

export const BUILTIN_CALENDAR_FEEDS = {
  china: { url: CHINA_CALENDAR_URL, name: '中国日历' },
  chinaOil: { url: CHINA_OIL_CALENDAR_URL, name: '中国油价调整日历' }
} as const

export type HolidayCalendarOption = HolidayCalendarType | keyof typeof BUILTIN_CALENDAR_FEEDS

export function getBuiltinCalendarFeed(type: string) {
  return Object.hasOwn(BUILTIN_CALENDAR_FEEDS, type)
    ? BUILTIN_CALENDAR_FEEDS[type as keyof typeof BUILTIN_CALENDAR_FEEDS]
    : undefined
}

export function getInternationalHolidays(year: number): Array<{
  title: string
  solarDate: string
  notes: string
  color: string
}> {
  const list: Array<{ title: string; solarDate: string; notes: string; color: string }> = [
    { title: "New Year's Day", solarDate: `${year}-01-01`, notes: 'Global Holiday', color: '#eb5757' },
    { title: "Valentine's Day", solarDate: `${year}-02-14`, notes: 'Celebration of love', color: '#e06f9f' },
    { title: "Earth Day", solarDate: `${year}-04-22`, notes: 'Environmental awareness', color: '#52b788' },
    { title: "International Workers' Day", solarDate: `${year}-05-01`, notes: 'Labour Day', color: '#eb5757' },
    { title: "Halloween", solarDate: `${year}-10-31`, notes: 'Costume & treats', color: '#ea9a5f' },
    { title: "Christmas Eve", solarDate: `${year}-12-24`, notes: 'Christmas Eve', color: '#52b788' },
    { title: "Christmas Day", solarDate: `${year}-12-25`, notes: 'Christmas celebration', color: '#eb5757' },
    { title: "New Year's Eve", solarDate: `${year}-12-31`, notes: 'End of year celebration', color: '#9a6dd7' }
  ]

  return list.sort((a, b) => a.solarDate.localeCompare(b.solarDate))
}

/**
 * Generate Event Inputs for Holiday Calendars
 */
export function generateHolidayEvents(
  calendarId: string,
  years: number[]
): CreateEventInput[] {
  const results: CreateEventInput[] = []

  for (const y of years) {
    const holidays = getInternationalHolidays(y)

    for (const h of holidays) {
      const startUtc = DateTime.fromISO(`${h.solarDate}T00:00:00`, { zone: 'utc' }).toISO()!
      const endUtc = DateTime.fromISO(`${h.solarDate}T23:59:59`, { zone: 'utc' }).toISO()!

      results.push({
        calendarId,
        title: h.title,
        dtStartUtc: startUtc,
        dtEndUtc: endUtc,
        allDay: true,
        notes: h.notes,
        color: h.color
      })
    }
  }

  return results
}
