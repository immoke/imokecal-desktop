import type { CalendarViewType } from './visible-range'

/**
 * Application Settings Interface & Defaults
 */

export const APP_LANGUAGES = {
  en: 'English',
  'zh-CN': '简体中文'
} as const

export type AppLocale = keyof typeof APP_LANGUAGES

export function isAppLocale(value: unknown): value is AppLocale {
  return typeof value === 'string' && Object.hasOwn(APP_LANGUAGES, value)
}

// Node timers only support delays up to 2^31 - 1 milliseconds.
export const MAX_CALENDAR_SYNC_INTERVAL_MINUTES = Math.floor(2_147_483_647 / 60_000)

export const CALENDAR_SYNC_INTERVAL_KEYS = [
  'calendarForegroundSyncIntervalMinutes',
  'calendarBackgroundSyncIntervalMinutes'
] as const

export type CalendarSyncIntervalKey = typeof CALENDAR_SYNC_INTERVAL_KEYS[number]

export function isCalendarSyncIntervalKey(key: unknown): key is CalendarSyncIntervalKey {
  return CALENDAR_SYNC_INTERVAL_KEYS.some((intervalKey) => intervalKey === key)
}

export function isCalendarSyncIntervalMinutes(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_CALENDAR_SYNC_INTERVAL_MINUTES
}

export interface AppSettings {
  locale: AppLocale
  /** View to show when the calendar window opens. */
  defaultView: CalendarViewType
  showLunar: boolean
  showWeekNumbers: boolean
  showMiniCalendar: boolean
  /** Draw tasks with a due date on the calendar grid. */
  showTasksOnCalendar: boolean
  taskAllDayReminderTime: string
  lastCreatedEventCalendarId: string
  /** JSON pair of task server ID and category ID. */
  lastCreatedTaskCategory: string
  /** The day weeks start on: 0 = Sunday, 1 = Monday, 6 = Saturday. Until it is
   *  chosen it follows the computer's region (see `defaultsForSystem`). */
  firstDayOfWeek: number
  timeFormat: '12h' | '24h'
  /** Short date pattern from the system's regional settings. */
  dateFormat: string
  theme: 'system' | 'dark' | 'light'
  themeAccent?: string
  themeCustomBg?: string
  themeOverlayOpacity?: number
  themeBlur?: number
  /** Taskbar-style auto-hide for the top app header (menu/nav/search/view bar).
   *  Off by default: the header holds Today, New event and the view switcher,
   *  which a new user has to be able to see. */
  autoHideHeader: boolean
  /** Hour the Day/Week timed grid is scrolled to by default (0-23). */
  dayStartHour: number
  /** Row height of one hour in the Day/Week timed grid. */
  hourBlockSize: 'small' | 'medium' | 'large'
  /** IANA zone name (e.g. "America/New_York") shown as a second hour gutter in
   *  Day/Week view - empty means disabled. */
  /** IANA zone for new events and events without a usable zone, or '' to follow this computer. */
  defaultTimeZone: string
  /** Grid step that dragging, dropping and edge-resizing snap to, in minutes.
   *  Also the shortest event a resize can produce - a 15-minute floor under a
   *  one-hour tick would let a drag land off the grid it just snapped to. */
  dragSnapMinutes: 15 | 30 | 60
  /** Gap between the times the event editor's time lists offer, in minutes.
   *  Separate from the drag step: a coarse list is quicker to pick from while
   *  a drag still lands on quarter hours, or the other way round. */
  timePickerStepMinutes: 15 | 30 | 60
  /** How long a new timed event is when it was started without a range of its
   *  own: a click on an empty slot, "New event here", Create, N. A dragged
   *  range keeps the range dragged (see event-length.ts). */
  defaultEventMinutes: 15 | 30 | 45 | 60 | 90 | 120
  /** Title suggestions always show the calendar's colour dot; this adds its name
   *  next to it. Off keeps the list to one line per suggestion. */
  suggestionShowCalendarName: boolean
  /** The reminder a new timed event starts with, in minutes before (on a
   *  calendar with no default of its own), saved with the event: an event
   *  rings only with its own reminders. null: none. */
  defaultReminderMinutes: number | null
  /** The same for all-day events, counted back from midnight on the day, so
   *  720 is "the day before at 12:00". null: none. */
  defaultAllDayReminderMinutes: number | null
  /** Look for new releases on GitHub and install them on quit. The only
   *  request the app makes that is not to a calendar provider. */
  checkForUpdates: boolean
  /** Minutes between calendar syncs while the main window is focused or in the background. */
  calendarForegroundSyncIntervalMinutes: number
  calendarBackgroundSyncIntervalMinutes: number
  /** Once a week, copy the database into the profile's `backups` folder,
   *  keeping the last four (`src/main/auto-backup.ts`). */
  autoBackup: boolean
  /** Closing the main window leaves imokecal running in the tray, so reminders
   *  and sync carry on. Off: closing the window quits. Has no effect where the
   *  desktop has no tray. */
  closeToTray: boolean
  /** Start imokecal, in the tray, when the user signs in to the computer - the
   *  only way reminders ring after a restart. Installed builds only. */
  launchAtLogin: boolean
  /** The emojis picked in the event editor and how often ("🍴:5 🎂:2", see
   *  title-emoji.ts): its "frequently used" row. Not a control. */
  favoriteEmojis: string
  /** The first-run welcome has been shown (or was not needed: a profile that
   *  already had events when this setting arrived). Not a control. */
  welcomeDone: boolean
}

/**
 * Language, date and time formats, and the start of the week follow the
 * computer until they have been set explicitly.
 */
export const DEFAULT_APP_SETTINGS: AppSettings = {
  locale: 'en',
  defaultView: 'month',
  showLunar: true,
  showWeekNumbers: true,
  // The sidebar holds the calendar list now, not just the mini calendar, so it
  // starts shown. Only the default moves: a user who switched it off stays off.
  showMiniCalendar: true,
  showTasksOnCalendar: true,
  taskAllDayReminderTime: '09:00',
  lastCreatedEventCalendarId: '',
  lastCreatedTaskCategory: '',
  firstDayOfWeek: 1, // ISO standard Monday
  timeFormat: '24h',
  dateFormat: 'dd/MM/yyyy',
  theme: 'system',
  themeAccent: '#5865f2',
  themeCustomBg: '',
  themeOverlayOpacity: 0.8,
  themeBlur: 8,
  autoHideHeader: false,
  dayStartHour: 7,
  hourBlockSize: 'medium',
  defaultTimeZone: '',
  dragSnapMinutes: 15,
  timePickerStepMinutes: 15,
  // An hour is what every new event was before the length could be chosen.
  defaultEventMinutes: 60,
  suggestionShowCalendarName: true,
  // One Calendar's: 15 minutes, and 12 hours before an all-day event. They
  // were 10 minutes and none; migration 032 moves a profile still on those.
  defaultReminderMinutes: 15,
  defaultAllDayReminderMinutes: 720,
  checkForUpdates: true,
  calendarForegroundSyncIntervalMinutes: 1,
  calendarBackgroundSyncIntervalMinutes: 5,
  autoBackup: true,
  closeToTray: true,
  launchAtLogin: false,
  favoriteEmojis: '',
  welcomeDone: false
}

/**
 * Whether `key` names a setting. The `settings` table also holds rows that are
 * not settings - the encrypted `token:<accountId>` credentials - and the IPC
 * handed those to the renderer and let it overwrite any key at all.
 */
export function isAppSettingKey(key: unknown): key is keyof AppSettings {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(DEFAULT_APP_SETTINGS, key)
}
