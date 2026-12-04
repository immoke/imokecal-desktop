import { describe, expect, it } from 'vitest'
import { parsePastedDateTime } from '../src/shared/pasted-date-time'

describe('pasting calendar dates and times', () => {
  it.each([
    ['12/4/2026 9:00', { date: '2026-12-04', time: '09:00' }],
    ['04/12/2026 9:00 PM', { date: '2026-04-12', time: '21:00' }],
    ['31/12/2026', { date: '2026-12-31' }],
    ['2026-12-04T09:00:45+08:00', { date: '2026-12-04', time: '09:00' }],
    ['2026.12.4', { date: '2026-12-04' }],
    ['２０２６年１２月４日 下午９：００', { date: '2026-12-04', time: '21:00' }],
    ['4 December 2026 9:00 AM', { date: '2026-12-04', time: '09:00' }],
    ['Dec 4, 2026, 9:00', { date: '2026-12-04', time: '09:00' }]
  ])('parses %s', (text, expected) => {
    expect(parsePastedDateTime(text, 'yyyy/MM/dd')).toEqual(expected)
  })

  it('uses the configured day order when both interpretations are possible', () => {
    expect(parsePastedDateTime('12/4/2026 9:00', 'dd/MM/yyyy')).toEqual({ date: '2026-04-12', time: '09:00' })
  })

  it.each(['30/02/2026', '2026-12-04 09:70', '2026-12-04 22:00 PM', 'meet Dec 4 2026', '9:00'])('rejects %s', (text) => {
    expect(parsePastedDateTime(text, 'yyyy/MM/dd')).toBeNull()
  })
})
