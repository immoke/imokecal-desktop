import { IANAZone } from 'luxon'
import { ipcMain } from 'electron'
import { IPC_CHANNELS } from '@shared/ipc-contract'
import { isAppLocale, isAppSettingKey, isCalendarSyncIntervalKey, isCalendarSyncIntervalMinutes, type AppSettings } from '@shared/settings-contract'
import { isCalendarView } from '@shared/visible-range'
import { isTaskReminderTime } from '@shared/task-model'
import { SettingsRepo } from '../db/repos/settings-repo'
import { getDatabase } from '../db/database'
import { applySettingEffect } from '../setting-effects'

export function registerSettingsIpcHandlers(): void {
  const db = getDatabase()
  const settingsRepo = new SettingsRepo(db)

  ipcMain.removeHandler(IPC_CHANNELS.SETTINGS.GET_ALL)
  ipcMain.removeHandler(IPC_CHANNELS.SETTINGS.GET)
  ipcMain.removeHandler(IPC_CHANNELS.SETTINGS.SET)

  ipcMain.handle(IPC_CHANNELS.SETTINGS.GET_ALL, () => {
    return settingsRepo.getAllSettings()
  })

  ipcMain.handle(IPC_CHANNELS.SETTINGS.GET, (_event, key: unknown) => {
    if (!isAppSettingKey(key)) throw new Error(`Unknown setting: ${String(key)}`)
    return settingsRepo.getSetting(key)
  })

  // Only settings, and only plain values: the same table holds each account's
  // encrypted credentials, which the renderer could otherwise overwrite.
  ipcMain.handle(IPC_CHANNELS.SETTINGS.SET, (_event, key: unknown, value: unknown) => {
    if (!isAppSettingKey(key)) throw new Error(`Unknown setting: ${String(key)}`)
    if (value !== null && !['string', 'number', 'boolean'].includes(typeof value)) {
      throw new Error(`Invalid value for setting ${key}`)
    }
    if (key === 'locale' && !isAppLocale(value)) throw new Error('Invalid app language')
    if (key === 'defaultView' && !isCalendarView(value)) throw new Error('Invalid value for setting defaultView')
    if (key === 'showTasksOnCalendar' && typeof value !== 'boolean') throw new Error('Invalid value for setting showTasksOnCalendar')
    if ((key === 'lastCreatedEventCalendarId' || key === 'lastCreatedTaskCategory') && typeof value !== 'string') {
      throw new Error('Invalid calendar or task category setting')
    }
    if (key === 'taskAllDayReminderTime' && !isTaskReminderTime(value)) throw new Error('Invalid all-day task reminder time')
    if (key === 'defaultTimeZone' && value !== '' && (typeof value !== 'string' || !IANAZone.isValidZone(value))) {
      throw new Error('Invalid default time zone')
    }
    if (isCalendarSyncIntervalKey(key) && !isCalendarSyncIntervalMinutes(value)) throw new Error('Invalid calendar sync interval')
    const saved = settingsRepo.setSetting(key, value as AppSettings[typeof key])
    applySettingEffect(key, value as AppSettings[typeof key])
    return saved
  })
}
