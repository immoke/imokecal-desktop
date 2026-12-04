import { DateTime } from 'luxon'

export interface PastedDateTime {
  date: string
  time?: string
}

/** Parse a clipboard date without letting the JavaScript engine guess the date order. */
export function parsePastedDateTime(raw: string, dateFormat: string): PastedDateTime | null {
  const text = raw.normalize('NFKC').trim().replace(/\s+/g, ' ')
  if (!text || text.length > 120) return null

  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/i.test(text)) {
    const iso = DateTime.fromISO(text, { setZone: true, zone: 'utc' })
    if (iso.isValid && iso.year > 0) return { date: iso.toISODate()!, time: iso.toFormat('HH:mm') }
  }

  const normalized = text.replace(/^(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})[日号]/, '$1/$2/$3 ')
    .replace(/(?:上午|下午)\s*(\d{1,2}:\d{2}(?::\d{2})?)$/, (clock, digits: string) =>
      `${digits} ${clock.startsWith('下午') ? 'PM' : 'AM'}`)
    .trim()
  const clock = /[T,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i.exec(normalized)
  const dateText = clock ? normalized.slice(0, clock.index).trim() : normalized
  const date = parseDate(dateText, dateFormat)
  if (!date) return null
  if (!clock) return { date }

  const hour = Number(clock[1])
  const minute = Number(clock[2])
  const period = clock[4]?.toUpperCase()
  if (minute > 59 || Number(clock[3] ?? 0) > 59 || (period ? hour < 1 || hour > 12 : hour > 23)) return null
  const hours = period ? hour % 12 + (period === 'PM' ? 12 : 0) : hour
  return { date, time: `${String(hours).padStart(2, '0')}:${clock[2]}` }
}

function parseDate(text: string, dateFormat: string): string | null {
  const yearFirst = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})$/.exec(text)
  if (yearFirst) return checkedDate(+yearFirst[1], +yearFirst[3], +yearFirst[4])

  const yearLast = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})$/.exec(text)
  if (yearLast) {
    const [, first, , second, year] = yearLast
    const dayFirst = +first > 12 || (+second <= 12 && /^d/i.test(dateFormat.trim()))
    return checkedDate(+year, +(dayFirst ? second : first), +(dayFirst ? first : second))
  }

  for (const format of ['MMM d yyyy', 'MMMM d yyyy', 'd MMM yyyy', 'd MMMM yyyy']) {
    const date = DateTime.fromFormat(text.replace(',', ''), format, { locale: 'en', zone: 'utc' })
    if (date.isValid && date.year > 0) return date.toISODate()
  }
  return null
}

function checkedDate(year: number, month: number, day: number): string | null {
  return year > 0 ? DateTime.utc(year, month, day).toISODate() : null
}
