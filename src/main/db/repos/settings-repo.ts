import { IANAZone } from 'luxon'
import type { ISqliteDatabase } from '../sqlite-driver'
import {
  CALENDAR_SYNC_INTERVAL_KEYS,
  DEFAULT_APP_SETTINGS,
  isAppLocale,
  isAppSettingKey,
  isCalendarSyncIntervalKey,
  isCalendarSyncIntervalMinutes,
  type AppSettings
} from '@shared/settings-contract'
import { isTaskReminderTime } from '@shared/task-model'
import type { SystemDefaults } from '@shared/locale-defaults'

/**
 * Defaults taken from the computer (language, clock, first day of the week),
 * set once at startup. A setting the user has never chosen keeps following
 * them; one they have chosen is a row in the table and wins.
 */
let systemDefaults: SystemDefaults = {}

export function setSystemDefaults(defaults: SystemDefaults): void {
  systemDefaults = { ...defaults }
}

function defaults(): AppSettings {
  return { ...DEFAULT_APP_SETTINGS, ...systemDefaults }
}

/** Rows in the settings table that are app state rather than settings. */
const FLAG_PREFIX = 'flag:'

/** Profiles used to keep a list of favourites. Use its first valid zone unless a default was saved. */
function legacyDefaultTimeZone(raw: string | undefined): string {
  if (!raw) return ''
  try {
    const list: unknown = JSON.parse(raw)
    return typeof list === 'string' ? list.split(',').map((zone) => zone.trim()).find((zone) => IANAZone.isValidZone(zone)) ?? '' : ''
  } catch {
    return ''
  }
}


export class SettingsRepo {
  constructor(private db: ISqliteDatabase) {}

  getAllSettings(): AppSettings {
    const rows = this.db.prepare('SELECT key, value FROM settings').all<{ key: string; value: string }>()
    const settings = defaults()
    if (!rows.some(({ key }) => key === 'defaultTimeZone')) {
      settings.defaultTimeZone = legacyDefaultTimeZone(rows.find(({ key }) => key === 'preferredTimeZones')?.value)
    }
    // Stored values are JSON as written by setSetting(); each key is trusted to
    // hold its own type, as everywhere settings are read.
    const values = settings as Record<keyof AppSettings, unknown>

    for (const row of rows) {
      // Credentials live in this table too; they are not settings.
      if (!isAppSettingKey(row.key)) continue
      try {
        values[row.key] = JSON.parse(row.value)
      } catch {
        values[row.key] = row.value
      }
    }

    if (!isAppLocale(settings.locale)) settings.locale = 'en'
    if (!isTaskReminderTime(settings.taskAllDayReminderTime)) settings.taskAllDayReminderTime = DEFAULT_APP_SETTINGS.taskAllDayReminderTime
    for (const key of CALENDAR_SYNC_INTERVAL_KEYS) {
      if (!isCalendarSyncIntervalMinutes(settings[key])) settings[key] = DEFAULT_APP_SETTINGS[key]
    }
    return settings
  }

  getSetting<K extends keyof AppSettings>(key: K): AppSettings[K] {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get<{ value: string }>(key)
    if (!row) {
      if (key === 'defaultTimeZone') {
        const legacy = this.db.prepare('SELECT value FROM settings WHERE key = ?').get<{ value: string }>('preferredTimeZones')
        return legacyDefaultTimeZone(legacy?.value) as AppSettings[K]
      }
      return defaults()[key]
    }
    try {
      const value: unknown = JSON.parse(row.value)
      if (key === 'locale' && !isAppLocale(value)) return 'en' as AppSettings[K]
      if (key === 'taskAllDayReminderTime' && !isTaskReminderTime(value)) return DEFAULT_APP_SETTINGS[key]
      if (isCalendarSyncIntervalKey(key) && !isCalendarSyncIntervalMinutes(value)) return DEFAULT_APP_SETTINGS[key]
      return value as AppSettings[K]
    } catch {
      if (key === 'locale') return (isAppLocale(row.value) ? row.value : 'en') as AppSettings[K]
      if (key === 'taskAllDayReminderTime') return DEFAULT_APP_SETTINGS[key]
      if (isCalendarSyncIntervalKey(key)) return DEFAULT_APP_SETTINGS[key]
      return row.value as unknown as AppSettings[K]
    }
  }

  setSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]): boolean {
    const now = new Date().toISOString()
    const serialized = JSON.stringify(value)

    this.db
      .prepare(
        `INSERT INTO settings (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(key, serialized, now)

    return true
  }

  /** Whether the user (or the app on their behalf) has ever stored `key`. */
  hasSetting(key: keyof AppSettings): boolean {
    return Boolean(this.db.prepare('SELECT 1 AS present FROM settings WHERE key = ?').get(key))
  }

  /** A one-time marker, such as "the tray notice has been shown". Never sent to
   *  the renderer: getAllSettings and the settings IPC read setting keys only. */
  getFlag(name: string): boolean {
    return Boolean(this.db.prepare('SELECT 1 AS present FROM settings WHERE key = ?').get(FLAG_PREFIX + name))
  }

  setFlag(name: string): void {
    this.db
      .prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES (?, 'true', ?)
         ON CONFLICT(key) DO NOTHING`
      )
      .run(FLAG_PREFIX + name, new Date().toISOString())
  }
}
