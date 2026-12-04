import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS, type ActiveReminder, type AppLocale, type ImokecalAPI } from '@shared/ipc-contract'
import type { Calendar, CreateEventInput, UpdateEventInput, EventException } from '@shared/event-model'

const imokecalApi: ImokecalAPI = {
  network: {
    getProxy: () => ipcRenderer.invoke(IPC_CHANNELS.NETWORK.GET_PROXY),
    saveProxy: (input) => ipcRenderer.invoke(IPC_CHANNELS.NETWORK.SAVE_PROXY, input),
    testProxy: (input) => ipcRenderer.invoke(IPC_CHANNELS.NETWORK.TEST_PROXY, input)
  },
  app: {
    getVersion: () => ipcRenderer.invoke(IPC_CHANNELS.APP.GET_VERSION),
    checkUpdate: () => ipcRenderer.invoke(IPC_CHANNELS.APP.CHECK_UPDATE),
    getLocale: () => ipcRenderer.invoke(IPC_CHANNELS.APP.GET_LOCALE),
    setLocale: (locale: AppLocale) => ipcRenderer.invoke(IPC_CHANNELS.APP.SET_LOCALE, locale),
    getPlatform: () => ipcRenderer.invoke(IPC_CHANNELS.APP.GET_PLATFORM),
    pickBackgroundImage: () => ipcRenderer.invoke(IPC_CHANNELS.APP.PICK_BACKGROUND_IMAGE),
    backupDatabase: () => ipcRenderer.invoke(IPC_CHANNELS.APP.BACKUP_DATABASE),
    restoreDatabase: () => ipcRenderer.invoke(IPC_CHANNELS.APP.RESTORE_DATABASE),
    showLogFile: () => ipcRenderer.invoke(IPC_CHANNELS.APP.SHOW_LOG_FILE),
    quit: () => ipcRenderer.invoke(IPC_CHANNELS.APP.QUIT)
  },
  tray: {
    action: (action) => ipcRenderer.invoke(IPC_CHANNELS.TRAY.ACTION, action)
  },
  settings: {
    getAll: () => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS.GET_ALL),
    get: (key) => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS.GET, key),
    set: (key, value) => ipcRenderer.invoke(IPC_CHANNELS.SETTINGS.SET, key, value)
  },
  auth: {
    connectGoogle: () => ipcRenderer.invoke(IPC_CHANNELS.AUTH.CONNECT_GOOGLE),
    disconnectGoogle: (accountId) => ipcRenderer.invoke(IPC_CHANNELS.AUTH.DISCONNECT_GOOGLE, accountId),
    connectMicrosoft: () => ipcRenderer.invoke(IPC_CHANNELS.AUTH.CONNECT_MICROSOFT),
    disconnectMicrosoft: (accountId) => ipcRenderer.invoke(IPC_CHANNELS.AUTH.DISCONNECT_MICROSOFT, accountId),
    connectCalDav: (input) => ipcRenderer.invoke(IPC_CHANNELS.AUTH.CONNECT_CALDAV, input),
    disconnectCalDav: (accountId) => ipcRenderer.invoke(IPC_CHANNELS.AUTH.DISCONNECT_CALDAV, accountId),
    listAccounts: () => ipcRenderer.invoke(IPC_CHANNELS.AUTH.LIST_ACCOUNTS),
    setSyncInterval: (accountId, key, minutes) => ipcRenderer.invoke(IPC_CHANNELS.AUTH.SET_SYNC_INTERVAL, accountId, key, minutes),
    detachAccount: (accountId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.AUTH.DETACH_ACCOUNT, accountId),
    providerStatus: () => ipcRenderer.invoke(IPC_CHANNELS.AUTH.PROVIDER_STATUS),
    oauthClient: (provider) => ipcRenderer.invoke(IPC_CHANNELS.AUTH.GET_OAUTH_CLIENT, provider),
    saveOAuthClient: (provider, client) => ipcRenderer.invoke(IPC_CHANNELS.AUTH.SAVE_OAUTH_CLIENT, provider, client),
    clearOAuthClient: (provider) => ipcRenderer.invoke(IPC_CHANNELS.AUTH.CLEAR_OAUTH_CLIENT, provider)
  },
  connections: {
    listReusable: (target) => ipcRenderer.invoke(IPC_CHANNELS.CONNECTIONS.LIST_REUSABLE, target),
    reuse: (target, sourceId) => ipcRenderer.invoke(IPC_CHANNELS.CONNECTIONS.REUSE, target, sourceId)
  },
  sync: {
    triggerNow: (sourceId) => ipcRenderer.invoke(IPC_CHANNELS.SYNC.TRIGGER_NOW, sourceId),
    getStatus: () => ipcRenderer.invoke(IPC_CHANNELS.SYNC.GET_STATUS),
    onChanged: (callback: () => void) => {
      // The renderer never sees the raw IpcRendererEvent - passing the sender
      // across the bridge would hand it a live handle into main.
      const listener = (): void => callback()
      ipcRenderer.on(IPC_CHANNELS.SYNC.CHANGED, listener)
      return () => ipcRenderer.removeListener(IPC_CHANNELS.SYNC.CHANGED, listener)
    }
  },
  reminders: {
    listActive: () => ipcRenderer.invoke(IPC_CHANNELS.REMINDERS.LIST_ACTIVE),
    dismiss: (key: string) => ipcRenderer.invoke(IPC_CHANNELS.REMINDERS.DISMISS, key),
    snooze: (key: string, minutes: number) =>
      ipcRenderer.invoke(IPC_CHANNELS.REMINDERS.SNOOZE, key, minutes),
    onChanged: (callback: (active: ActiveReminder[]) => void) => {
      const listener = (_event: unknown, active: ActiveReminder[]): void => callback(active)
      ipcRenderer.on(IPC_CHANNELS.REMINDERS.CHANGED, listener)
      return () => ipcRenderer.removeListener(IPC_CHANNELS.REMINDERS.CHANGED, listener)
    }
  },
  calendars: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.CALENDAR.LIST),
    create: (data: { name: string; color: string }) =>
      ipcRenderer.invoke(IPC_CHANNELS.CALENDAR.CREATE, data),
    synologyAccounts: () => ipcRenderer.invoke(IPC_CHANNELS.CALENDAR.SYNOLOGY_ACCOUNTS),
    createSynology: (accountId, data) => ipcRenderer.invoke(IPC_CHANNELS.CALENDAR.CREATE_SYNOLOGY, accountId, data),
    renameSynology: (id, name) => ipcRenderer.invoke(IPC_CHANNELS.CALENDAR.RENAME_SYNOLOGY, id, name),
    deleteSynology: (id) => ipcRenderer.invoke(IPC_CHANNELS.CALENDAR.DELETE_SYNOLOGY, id),
    update: (id: string, data: Partial<Pick<Calendar, 'name' | 'color' | 'isVisible'>>) =>
      ipcRenderer.invoke(IPC_CHANNELS.CALENDAR.UPDATE, id, data),
    delete: (id: string, options?: { moveEventsTo?: string }) =>
      ipcRenderer.invoke(IPC_CHANNELS.CALENDAR.DELETE, id, options),
    eventCount: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.CALENDAR.EVENT_COUNT, id)
  },
  tasks: {
    servers: () => ipcRenderer.invoke(IPC_CHANNELS.TASKS.SERVERS),
    saveServer: (input) => ipcRenderer.invoke(IPC_CHANNELS.TASKS.SAVE_SERVER, input),
    removeServer: (id) => ipcRenderer.invoke(IPC_CHANNELS.TASKS.REMOVE_SERVER, id),
    list: (accountId) => ipcRenderer.invoke(IPC_CHANNELS.TASKS.LIST, accountId),
    create: (accountId, input) => ipcRenderer.invoke(IPC_CHANNELS.TASKS.CREATE, accountId, input),
    update: (accountId, id, input) => ipcRenderer.invoke(IPC_CHANNELS.TASKS.UPDATE, accountId, id, input),
    delete: (accountId, id) => ipcRenderer.invoke(IPC_CHANNELS.TASKS.DELETE, accountId, id),
    setCompleted: (accountId, id, completed) => ipcRenderer.invoke(IPC_CHANNELS.TASKS.SET_COMPLETED, accountId, id, completed),
    onCompletionChanged: (callback) => {
      const listener = (_event: unknown, accountId: string): void => callback(accountId)
      ipcRenderer.on(IPC_CHANNELS.TASKS.COMPLETION_CHANGED, listener)
      return () => ipcRenderer.removeListener(IPC_CHANNELS.TASKS.COMPLETION_CHANGED, listener)
    },
    changeList: (accountId, change) => ipcRenderer.invoke(IPC_CHANNELS.TASKS.CHANGE_LIST, accountId, change)
  },
  events: {
    queryRange: (calendarIds: string[], startUtc: string, endUtc: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.EVENT.QUERY_RANGE, calendarIds, startUtc, endUtc),
    getById: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.EVENT.GET_BY_ID, id),
    create: (input: CreateEventInput) => ipcRenderer.invoke(IPC_CHANNELS.EVENT.CREATE, input),
    update: (id: string, input: UpdateEventInput) =>
      ipcRenderer.invoke(IPC_CHANNELS.EVENT.UPDATE, id, input),
    delete: (id: string) => ipcRenderer.invoke(IPC_CHANNELS.EVENT.DELETE, id),
    move: (input) => ipcRenderer.invoke(IPC_CHANNELS.EVENT.MOVE, input),
    copy: (input) => ipcRenderer.invoke(IPC_CHANNELS.EVENT.COPY, input),
    updateScope: (input) => ipcRenderer.invoke(IPC_CHANNELS.EVENT.UPDATE_SCOPE, input),
    deleteScope: (input) => ipcRenderer.invoke(IPC_CHANNELS.EVENT.DELETE_SCOPE, input),
    upsertException: (exception: Omit<EventException, 'id' | 'createdAt' | 'updatedAt'>) =>
      ipcRenderer.invoke(IPC_CHANNELS.EVENT.UPSERT_EXCEPTION, exception),
    materializeLunar: (input) => ipcRenderer.invoke(IPC_CHANNELS.EVENT.MATERIALIZE_LUNAR, input),
    detachLunar: (input) => ipcRenderer.invoke(IPC_CHANNELS.EVENT.DETACH_LUNAR, input),
    search: (query: string, limit?: number) =>
      ipcRenderer.invoke(IPC_CHANNELS.EVENT.SEARCH, query, limit),
    suggestTitles: (options) => ipcRenderer.invoke(IPC_CHANNELS.EVENT.SUGGEST_TITLES, options),
    suggestLocations: (options) => ipcRenderer.invoke(IPC_CHANNELS.EVENT.SUGGEST_LOCATIONS, options),
    shareIcs: (eventId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.EVENT.SHARE_ICS, eventId),
    listConflicts: () => ipcRenderer.invoke(IPC_CHANNELS.EVENT.LIST_CONFLICTS),
    resolveConflict: (eventId: string, resolution: 'keepMine' | 'keepTheirs') =>
      ipcRenderer.invoke(IPC_CHANNELS.EVENT.RESOLVE_CONFLICT, eventId, resolution),
    respond: (eventId, response) => ipcRenderer.invoke(IPC_CHANNELS.EVENT.RESPOND, eventId, response),
    restore: (snapshot, occurrenceStartUtc) =>
      ipcRenderer.invoke(IPC_CHANNELS.EVENT.RESTORE, snapshot, occurrenceStartUtc)
  },
  screenshot: {
    save: (suggestedName, bounds) => ipcRenderer.invoke(IPC_CHANNELS.SCREENSHOT.SAVE, suggestedName, bounds),
    showSaved: () => ipcRenderer.invoke(IPC_CHANNELS.SCREENSHOT.SHOW_SAVED)
  },
  ics: {
    importIcs: (targetCalendarId: string, icsContent: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.ICS.IMPORT, targetCalendarId, icsContent),
    exportIcs: (calendarId: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.ICS.EXPORT, calendarId),
    takeOpenedFiles: () => ipcRenderer.invoke(IPC_CHANNELS.ICS.TAKE_OPENED),
    onFileOpened: (callback: () => void) => {
      const listener = (): void => callback()
      ipcRenderer.on(IPC_CHANNELS.ICS.FILE_OPENED, listener)
      return () => ipcRenderer.removeListener(IPC_CHANNELS.ICS.FILE_OPENED, listener)
    }
  },
  holidays: {
    subscribe: (type) =>
      ipcRenderer.invoke(IPC_CHANNELS.HOLIDAYS.SUBSCRIBE, type),
    unsubscribe: (type) =>
      ipcRenderer.invoke(IPC_CHANNELS.HOLIDAYS.UNSUBSCRIBE, type)
  },
  subscriptions: {
    listOutlook: () => ipcRenderer.invoke(IPC_CHANNELS.SUBSCRIPTIONS.LIST_OUTLOOK),
    addOutlook: (storeId) => ipcRenderer.invoke(IPC_CHANNELS.SUBSCRIPTIONS.ADD_OUTLOOK, storeId),
    add: (url: string, name?: string) => ipcRenderer.invoke(IPC_CHANNELS.SUBSCRIPTIONS.ADD, url, name),
    refresh: (calendarId: string) => ipcRenderer.invoke(IPC_CHANNELS.SUBSCRIPTIONS.REFRESH, calendarId)
  }
}

// Expose safe API to renderer via context bridge
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('imokecal', imokecalApi)
  } catch {
    // Without the bridge the renderer has no window.imokecal and falls back to defaults.
  }
} else {
  // @ts-expect-error - fallback for non-context-isolated test renderers
  window.imokecal = imokecalApi
}
