import { ipcMain } from 'electron'
import { IPC_CHANNELS } from '../../shared/ipc-contract'
import { getBuiltinCalendarFeed, isGeneratedHolidayCalendar, type HolidayCalendarOption } from '../../shared/holiday-calendars'
import { getDatabase } from '../db/database'
import { CalendarsRepo } from '../db/repos/calendars-repo'
import { countCalendarEvents, removeCalendar } from '../db/repos/remove-calendar'
import { subscribeHolidayCalendar, unsubscribeHolidayCalendar } from '../holidays/holiday-subscription'
import { addSubscription } from '../subscriptions/ics-subscription'

export function registerHolidayIpcHandlers(): void {
  ipcMain.removeHandler(IPC_CHANNELS.HOLIDAYS.SUBSCRIBE)
  ipcMain.removeHandler(IPC_CHANNELS.HOLIDAYS.UNSUBSCRIBE)

  ipcMain.handle(IPC_CHANNELS.HOLIDAYS.SUBSCRIBE, async (_event, type: HolidayCalendarOption) => {
    const db = getDatabase()
    const feed = getBuiltinCalendarFeed(type)
    if (feed) {
      const calendar = await addSubscription(db, feed.url, feed.name, { reuseExisting: true })
      return { calendarId: calendar.id, count: countCalendarEvents(db, calendar.id) }
    }
    if (!isGeneratedHolidayCalendar(type)) throw new Error('Unknown holiday calendar')
    return subscribeHolidayCalendar(db, type)
  })

  ipcMain.handle(IPC_CHANNELS.HOLIDAYS.UNSUBSCRIBE, async (_event, type: HolidayCalendarOption) => {
    const db = getDatabase()
    const feed = getBuiltinCalendarFeed(type)
    if (feed) {
      const calendar = new CalendarsRepo(db).listCalendars().find((entry) => entry.subscriptionUrl === feed.url)
      return calendar ? removeCalendar(db, calendar.id) : false
    }
    if (!isGeneratedHolidayCalendar(type)) throw new Error('Unknown holiday calendar')
    return unsubscribeHolidayCalendar(db, type)
  })
}
