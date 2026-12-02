import { describe, it, expect } from 'vitest'
import { DateTime } from 'luxon'
import { parseEntry, applyEntry, type EntrySlot } from '../src/shared/natural-entry'

// Thursday 5 November 2026, weeks starting on Monday.
const today = DateTime.fromISO('2026-11-05T10:20:00')
const context = { today, firstDayOfWeek: 1 }
const parse = (text: string) => parseEntry(text, context)

describe('parseEntry, English', () => {
  it.each([
    ['Lunch with Sam tomorrow at 12:30', { title: 'Lunch with Sam', date: '2026-11-06', start: '12:30' }],
    ['Dentist friday 10am', { title: 'Dentist', date: '2026-11-06', start: '10:00' }],
    ['Dentist next friday 10am', { title: 'Dentist', date: '2026-11-13', start: '10:00' }],
    ['Dentist on friday next week at 10am', { title: 'Dentist', date: '2026-11-13', start: '10:00' }],
    ['Review Dec 3 2pm', { title: 'Review', date: '2026-12-03', start: '14:00' }],
    ['Trip the 3rd of March', { title: 'Trip', date: '2027-03-03' }],
    ['Trip on December 24th, 2026', { title: 'Trip', date: '2026-12-24' }],
    ['Call in 3 days', { title: 'Call', date: '2026-11-08' }],
    ['Offsite all day monday', { title: 'Offsite', date: '2026-11-09', allDay: true }],
    ['Meeting 9-10:30am', { title: 'Meeting', start: '09:00', end: '10:30' }],
    ['Meeting 3-5pm', { title: 'Meeting', start: '15:00', end: '17:00' }],
    ['Meeting 11-1pm', { title: 'Meeting', start: '11:00', end: '13:00' }],
    ['Meeting for 30 minutes at 4pm', { title: 'Meeting', start: '16:00', durationMinutes: 30 }],
    ['Dinner at 7', { title: 'Dinner', start: '19:00' }],
    ['Team lunch at noon', { title: 'Team lunch', start: '12:00' }],
    ['Movie tonight at 8', { title: 'Movie', date: '2026-11-05', start: '20:00' }],
    ['Standup every monday 9:15', { title: 'Standup', date: '2026-11-09', start: '09:15', repeat: { kind: 'weekly', byDay: 'MO' } }],
    ['Birthday 12/8', { title: 'Birthday', date: '2027-08-12' }],
    ['Water the plants weekly', { title: 'Water the plants', repeat: { kind: 'weekly' } }]
  ])('%s', (text, expected) => {
    expect(parse(text)).toMatchObject(expected)
  })

  it.each([['I may be late'], ['Ship v2.0'], ['Room 12'], ['Sunset walk']])('leaves "%s" alone', (text) => {
    expect(parse(text)).toBeNull()
  })

  it('lists what it recognised, as typed', () => {
    expect(parse('Meeting at 3pm Friday')?.matched).toEqual(['at 3pm', 'Friday'])
  })
})

// The editor's emoji button puts an emoji in front of the title. It is part
// of the title: what the title says about when is read past it, and it stays.
describe('parseEntry, a title that starts with an emoji', () => {
  it.each([
    ['🍴 Lunch tomorrow at 12:30', { title: '🍴 Lunch', date: '2026-11-06', start: '12:30' }],
    ['🍴Lunch tomorrow at 12:30', { title: '🍴Lunch', date: '2026-11-06', start: '12:30' }],
    ['🧑‍💻 Standup every monday 9:15', { title: '🧑‍💻 Standup', date: '2026-11-09', start: '09:15', repeat: { kind: 'weekly', byDay: 'MO' } }],
    ['❤️ Dinner at 7', { title: '❤️ Dinner', start: '19:00' }],
    // A keycap is an emoji, not an hour or a day.
    ['1️⃣ Review Dec 3 2pm', { title: '1️⃣ Review', date: '2026-12-03', start: '14:00' }]
  ])('%s', (text, expected) => {
    expect(parse(text)).toMatchObject(expected)
  })

  it('reads the same date and time as the title without the emoji', () => {
    for (const text of ['Lunch with Sam tomorrow at 12:30', 'Review Friday at 3pm', 'Meeting 3-5pm']) {
      const plain = parse(text)!
      expect(parse(`🍴 ${text}`)).toEqual({ ...plain, title: `🍴 ${plain.title}` })
    }
  })

  it.each([['🍴 Lunch'], ['3️⃣ Room 3'], ['🎂 Birthday'], ['☀️ Sunset walk']])('leaves "%s" alone', (text) => {
    expect(parse(text)).toBeNull()
  })
})

describe('applyEntry', () => {
  const slot: EntrySlot = {
    allDay: false,
    startDate: '2026-11-04',
    startTime: '10:00',
    endDate: '2026-11-04',
    endTime: '11:30'
  }
  const entry = (extra: object) => ({ title: 'x', matched: [], ...extra })

  it('a time alone keeps the day and the length', () => {
    expect(applyEntry(slot, entry({ start: '15:00' }))).toEqual({
      allDay: false,
      startDate: '2026-11-04',
      startTime: '15:00',
      endDate: '2026-11-04',
      endTime: '16:30'
    })
  })

  it('a day alone keeps the hours', () => {
    expect(applyEntry(slot, entry({ date: '2026-11-06' }))).toEqual({ ...slot, startDate: '2026-11-06', endDate: '2026-11-06' })
  })

  it('an end before the start is the next day', () => {
    expect(applyEntry(slot, entry({ start: '22:00', end: '01:00' }))).toMatchObject({
      startDate: '2026-11-04',
      endDate: '2026-11-05',
      endTime: '01:00'
    })
  })

  it('a time on an all-day slot makes it an hour long', () => {
    const allDay = { ...slot, allDay: true, endDate: '2026-11-05' }
    expect(applyEntry(allDay, entry({ start: '09:00' }))).toEqual({
      allDay: false,
      startDate: '2026-11-04',
      startTime: '09:00',
      endDate: '2026-11-04',
      endTime: '10:00'
    })
  })

  it('a time on an all-day slot makes it as long as new events are set to be', () => {
    const allDay = { ...slot, allDay: true, endDate: '2026-11-05' }
    expect(applyEntry(allDay, entry({ start: '09:00' }), 30)).toMatchObject({ allDay: false, startTime: '09:00', endTime: '09:30' })
    expect(applyEntry(allDay, entry({ start: '23:00' }), 120)).toMatchObject({
      startDate: '2026-11-04',
      startTime: '23:00',
      endDate: '2026-11-05',
      endTime: '01:00'
    })
    // A length or an end that was typed still wins, and a timed slot keeps its own.
    expect(applyEntry(allDay, entry({ start: '09:00', durationMinutes: 45 }), 30)).toMatchObject({ endTime: '09:45' })
    expect(applyEntry(allDay, entry({ start: '09:00', end: '11:00' }), 30)).toMatchObject({ endTime: '11:00' })
    expect(applyEntry(slot, entry({ start: '15:00' }), 30)).toMatchObject({ startTime: '15:00', endTime: '16:30' })
  })

  it('a length alone keeps the start', () => {
    expect(applyEntry(slot, entry({ durationMinutes: 45 }))).toMatchObject({ startTime: '10:00', endTime: '10:45' })
  })

  it('all day keeps a multi-day span', () => {
    const span = { ...slot, allDay: true, endDate: '2026-11-06' }
    expect(applyEntry(span, entry({ date: '2026-11-10', allDay: true }))).toMatchObject({
      startDate: '2026-11-10',
      endDate: '2026-11-12'
    })
  })
})
