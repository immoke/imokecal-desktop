import { describe, it, expect } from 'vitest'
import { defaultsForSystem } from '../src/shared/locale-defaults'

describe('defaults from the computer', () => {
  it('uses Simplified Chinese for a Chinese system language', () => {
    expect(defaultsForSystem('zh-Hans-CN', 'zh-CN')).toMatchObject({ locale: 'zh-CN', timeFormat: '24h', dateFormat: 'yyyy/MM/dd' })
  })

  it('starts a US computer in English, 12-hour, weeks from Sunday', () => {
    expect(defaultsForSystem('en-US', 'en-US')).toEqual({ locale: 'en', timeFormat: '12h', dateFormat: 'MM/dd/yyyy', firstDayOfWeek: 0 })
  })

  it('takes the clock and week from the region, not the menu language', () => {
    // English menus with British regional formats, as Windows allows.
    expect(defaultsForSystem('en-US', 'en-GB')).toEqual({ locale: 'en', timeFormat: '24h', dateFormat: 'dd/MM/yyyy', firstDayOfWeek: 1 })
    expect(defaultsForSystem('zh-CN', 'en-US')).toMatchObject({ locale: 'zh-CN', timeFormat: '12h', firstDayOfWeek: 0 })
  })

  it('falls back to English for languages the app does not have', () => {
    expect(defaultsForSystem('de-DE', 'de-DE')).toEqual({ locale: 'en', timeFormat: '24h', dateFormat: 'dd.MM.yyyy', firstDayOfWeek: 1 })
  })

  it('knows a Saturday-first week', () => {
    expect(defaultsForSystem('ar-EG', 'ar-EG').firstDayOfWeek).toBe(6)
  })

  it('says nothing when it is told nothing usable', () => {
    expect(defaultsForSystem(undefined, undefined)).toEqual({})
    expect(defaultsForSystem('not a tag', undefined)).toEqual({})
  })
})
