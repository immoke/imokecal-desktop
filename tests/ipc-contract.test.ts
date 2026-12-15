import { describe, it, expect } from 'vitest'
import { IPC_CHANNELS, type AppLocale, type ImokecalAPI } from '../src/shared/ipc-contract'
import { DEFAULT_APP_SETTINGS, type AppSettings } from '../src/shared/settings-contract'

describe('IPC Channels and Contracts', () => {
  it('should define structured and valid IPC channels', () => {
    expect(IPC_CHANNELS.APP.GET_VERSION).toBe('imokecal:app:get-version')
    expect(IPC_CHANNELS.APP.GET_LOCALE).toBe('imokecal:app:get-locale')
    expect(IPC_CHANNELS.APP.SET_LOCALE).toBe('imokecal:app:set-locale')
    expect(IPC_CHANNELS.APP.GET_PLATFORM).toBe('imokecal:app:get-platform')
  })

  it('should enforce channels prefix naming convention', () => {
    Object.values(IPC_CHANNELS.APP).forEach((channel) => {
      expect(channel.startsWith('imokecal:app:')).toBe(true)
    })
  })

  it('should support valid AppLocale values', () => {
    const validLocales: AppLocale[] = ['zh-CN', 'en']
    expect(validLocales).toContain('zh-CN')
    expect(validLocales).toContain('en')
  })

  it('should fulfill ImokecalAPI contract mock implementation', async () => {
    let mockLocale: AppLocale = 'zh-CN'
    const mockImokecal: ImokecalAPI = {
      network: {
        getProxy: async () => ({
          config: { mode: 'direct' }, useAuthentication: false, username: '', hasPassword: false, unavailable: false, testUrl: null
        }),
        saveProxy: async () => ({ success: false, problem: 'applyFailed' }),
        testProxy: async () => ({ success: false, problem: 'testFailed' })
      },
      app: {
        getVersion: async () => '0.1.0',
        checkUpdate: async () => {},
        getLocale: async () => mockLocale,
        setLocale: async (loc: AppLocale) => {
          if (loc === 'zh-CN' || loc === 'en') {
            mockLocale = loc
            return true
          }
          return false
        },
        getPlatform: async () => 'win32',
        pickBackgroundImage: async () => null,
        backupDatabase: async () => ({ success: true }),
        restoreDatabase: async () => ({ success: false, message: 'cancelled' }),
        showLogFile: async () => true,
        quit: async () => {}
      },
      tray: { action: async () => {} },
      settings: {
        getAll: async () => ({
          locale: 'en',
          defaultView: 'month',
          showLunar: true,
          showWeekNumbers: true,
          showMiniCalendar: false,
          showTasksOnCalendar: true,
          taskAllDayReminderTime: '09:00',
          lastCreatedEventCalendarId: '',
          lastCreatedTaskCategory: '',
          firstDayOfWeek: 1,
          timeFormat: '24h',
          dateFormat: 'yyyy/MM/dd',
          theme: 'light',
          autoHideHeader: true,
          dayStartHour: 7,
          hourBlockSize: 'medium',
          defaultTimeZone: '',
          dragSnapMinutes: 15,
          timePickerStepMinutes: 15,
          defaultEventMinutes: 60,
          suggestionShowCalendarName: true,
          defaultReminderMinutes: 10,
          defaultAllDayReminderMinutes: null,
          checkForUpdates: true,
          calendarForegroundSyncIntervalMinutes: 1,
          calendarBackgroundSyncIntervalMinutes: 5,
          autoBackup: true,
          closeToTray: true,
          launchAtLogin: false,
          favoriteEmojis: '',
          welcomeDone: true,
        }),
        get: async <K extends keyof AppSettings>(key: K) => DEFAULT_APP_SETTINGS[key],
        set: async () => true
      },
      auth: {
        connectGoogle: async () => ({ success: true }),
        disconnectGoogle: async () => true,
        connectMicrosoft: async () => ({ success: true }),
        disconnectMicrosoft: async () => true,
        connectCalDav: async () => ({ success: true }),
        disconnectCalDav: async () => true,
        listAccounts: async () => [],
        setSyncInterval: async () => {},
        detachAccount: async () => ({ success: true, calendarCount: 0, eventCount: 0 }),
        providerStatus: async () => ({ google: true, microsoft: true }),
        oauthClient: async () => ({ source: 'none', hasSecret: false, canSave: true }),
        saveOAuthClient: async () => undefined,
        clearOAuthClient: async () => undefined
      },
      connections: {
        listReusable: async () => [],
        reuse: async () => 'fixture'
      },
      sync: {
        triggerNow: async () => ({ success: true, pulledCount: 0, pushedCount: 0, errorCount: 0 }),
        getStatus: async () => ({ isSyncing: false, pendingPushesCount: 0, connectedAccounts: [] }),
        onChanged: () => () => {}
      },
      reminders: {
        listActive: async () => [],
        dismiss: async () => {},
        snooze: async () => {},
        onChanged: () => () => {}
      },
      calendars: {
        synologyAccounts: async () => [],
        createSynology: async () => {},
        renameSynology: async () => {},
        deleteSynology: async () => ({ success: true }),
        list: async () => [],
        create: async (d) => ({
          id: 'c1',
          accountId: 'a1',
          name: d.name,
          color: d.color,
          isVisible: true,
          isReadOnly: false,
          isDefault: true,
          createdAt: '',
          updatedAt: ''
        }),
        update: async (id, d) => ({
          id,
          accountId: 'a1',
          name: d.name || '',
          color: d.color || '',
          isVisible: d.isVisible ?? true,
          isReadOnly: false,
          isDefault: true,
          createdAt: '',
          updatedAt: ''
        }),
        delete: async () => true,
        eventCount: async () => 0
      },
      tasks: {
        servers: async () => [],
        saveServer: async ({ name, username, serverUrl }) => ({ id: 'fixture', name, username, serverUrl }),
        removeServer: async () => {},
        list: async () => [],
        create: async (_accountId, { requestId, listId, title, dueDate }) => ({
          id: requestId, listId, title, dueDate, completed: false, readOnly: false
        }),
        update: async () => ({ status: 'changed' }),
        delete: async () => 'deleted',
        setCompleted: async () => ({ status: 'changed' }),
        onCompletionChanged: () => () => {},
        changeList: async () => {}
      },
      events: {
        queryRange: async () => [],
        getById: async () => null,
        create: async (input) => ({
          id: 'e1',
          calendarId: input.calendarId,
          uid: 'u1',
          title: input.title,
          dtStartUtc: input.dtStartUtc,
          dtEndUtc: input.dtEndUtc,
          tzid: input.tzid || 'UTC',
          allDay: input.allDay || false,
          dirty: false,
          isDeleted: false,
          createdAt: '',
          updatedAt: ''
        }),
        update: async (id, input) => ({
          id,
          calendarId: 'c1',
          uid: 'u1',
          title: input.title || '',
          dtStartUtc: input.dtStartUtc || '',
          dtEndUtc: input.dtEndUtc || '',
          tzid: input.tzid || 'UTC',
          allDay: input.allDay || false,
          dirty: false,
          isDeleted: false,
          createdAt: '',
          updatedAt: ''
        }),
        delete: async () => true,
        move: async (input) => ({
          id: input.eventId,
          calendarId: input.targetCalendarId || 'c1',
          uid: 'u1',
          title: '',
          dtStartUtc: input.dtStartUtc,
          dtEndUtc: input.dtEndUtc,
          tzid: 'UTC',
          allDay: false,
          dirty: false,
          isDeleted: false,
          createdAt: '',
          updatedAt: ''
        }),
        copy: async (input) => ({
          id: 'e2',
          calendarId: input.targetCalendarId || 'c1',
          uid: 'u2',
          title: '',
          dtStartUtc: input.dtStartUtc,
          dtEndUtc: input.dtEndUtc,
          tzid: 'UTC',
          allDay: false,
          dirty: false,
          isDeleted: false,
          createdAt: '',
          updatedAt: ''
        }),
        updateScope: async () => true,
        deleteScope: async () => true,
        upsertException: async (ex) => ({
          id: 'ex1',
          masterEventId: ex.masterEventId,
          originalStartUtc: ex.originalStartUtc,
          isCancelled: ex.isCancelled,
          createdAt: '',
          updatedAt: ''
        }),
        materializeLunar: async () => ({ count: 0 }),
        detachLunar: async () => ({ count: 0 }),
        search: async () => [],
        suggestTitles: async () => [],
        suggestLocations: async () => [],
        shareIcs: async () => ({ success: true }),
        listConflicts: async () => [],
        respond: async () => ({}) as never,
        restore: async () => ({}) as never,
        resolveConflict: async () => true
      },
      screenshot: {
        save: async () => ({ saved: true }),
        showSaved: async () => true
      },
      ics: {
        importIcs: async () => ({ success: true, importedCount: 0, errorCount: 0 }),
        exportIcs: async () => ({ success: true, filePath: '/tmp/calendar.ics' }),
        takeOpenedFiles: async () => [],
        onFileOpened: () => () => {}
      },
      subscriptions: {
        listOutlook: async () => [],
        addOutlook: async () => { throw new Error('No local Outlook calendar') },
        add: async () => ({}) as never,
        refresh: async () => 0
      },
      holidays: {
        subscribe: async (_type) => ({ calendarId: 'cal_h1', count: 10 }),
        unsubscribe: async (_type) => true
      }
    }

    expect(await mockImokecal.app.getVersion()).toBe('0.1.0')
    expect(await mockImokecal.app.getLocale()).toBe('zh-CN')
    expect(await mockImokecal.app.setLocale('en')).toBe(true)
    expect(await mockImokecal.app.getLocale()).toBe('en')
    expect(await mockImokecal.app.getPlatform()).toBe('win32')
    expect(await mockImokecal.calendars.list()).toEqual([])
    expect(await mockImokecal.events.queryRange([], '', '')).toEqual([])
  })
})

