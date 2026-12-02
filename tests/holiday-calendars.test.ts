import { describe, expect, it } from 'vitest'
import { generateHolidayEvents, getInternationalHolidays } from '../src/shared/holiday-calendars'

describe('holiday calendars', () => {
  it('should generate International holidays for 2026', () => {
    const intl2026 = getInternationalHolidays(2026)
    expect(intl2026.length).toBeGreaterThanOrEqual(8)
    expect(intl2026.some((h) => h.title === "New Year's Day" && h.solarDate === '2026-01-01')).toBe(true)
    expect(intl2026.some((h) => h.title === 'Christmas Day' && h.solarDate === '2026-12-25')).toBe(true)
  })

  it('should generate event inputs for multiple years', () => {
    const events = generateHolidayEvents('cal_holidays', [2026, 2027])
    expect(events).toHaveLength(16)
    expect(events[0].calendarId).toBe('cal_holidays')
    expect(events[0].allDay).toBe(true)
  })
})
