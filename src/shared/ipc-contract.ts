/**
 * Type-safe IPC channels, payloads, and API signatures for imokecal
 */

import type {
  Calendar,
  CalendarAccount,
  SynologyCalendarDeleteResult,
  CalendarEvent,
  EventException,
  EventSearchResult,
  RsvpResponse,
  ExpandedOccurrence,
  CreateEventInput,
  UpdateEventInput,
  MoveEventInput,
  CopyEventInput,
  UpdateRecurringScopeInput,
  DeleteRecurringScopeInput,
  MaterializeLunarInput,
  DetachLunarInput,
  SyncStatus,
  SyncResult,
  SyncConflict
} from './event-model'
import type { SuggestTitlesOptions, TitleSuggestion } from './title-suggestions'
import type { LocationSuggestion } from './location-suggestions'
import type { AppLocale, AppSettings, CalendarSyncIntervalKey } from './settings-contract'
import type { OAuthClientForm, OAuthClientInfo, OAuthProvider } from './oauth-client'
import type { HolidayCalendarOption } from './holiday-calendars'
import type { NetworkProxyInput, NetworkProxySaveResult, NetworkProxyState, NetworkProxyTestResult } from './network-proxy'
import type {
  CalDavTask, CalDavTaskList, CalDavTaskListChange, CreateTaskInput, TaskDeleteResult,
  TaskServer, TaskServerInput, TaskUpdateResult, UpdateTaskInput
} from './task-model'

export const IPC_CHANNELS = {
  APP: {
    GET_VERSION: 'imokecal:app:get-version',
    CHECK_UPDATE: 'imokecal:app:check-update',
    GET_LOCALE: 'imokecal:app:get-locale',
    SET_LOCALE: 'imokecal:app:set-locale',
    GET_PLATFORM: 'imokecal:app:get-platform',
    PICK_BACKGROUND_IMAGE: 'imokecal:app:pick-background-image',
    BACKUP_DATABASE: 'imokecal:app:backup-database',
    RESTORE_DATABASE: 'imokecal:app:restore-database',
    SHOW_LOG_FILE: 'imokecal:app:show-log-file',
    QUIT: 'imokecal:app:quit'
  },
  SETTINGS: {
    GET_ALL: 'imokecal:settings:get-all',
    GET: 'imokecal:settings:get',
    SET: 'imokecal:settings:set'
  },
  NETWORK: {
    GET_PROXY: 'imokecal:network:get-proxy',
    SAVE_PROXY: 'imokecal:network:save-proxy',
    TEST_PROXY: 'imokecal:network:test-proxy'
  },
  AUTH: {
    CONNECT_GOOGLE: 'imokecal:auth:connect-google',
    DISCONNECT_GOOGLE: 'imokecal:auth:disconnect-google',
    CONNECT_MICROSOFT: 'imokecal:auth:connect-microsoft',
    DISCONNECT_MICROSOFT: 'imokecal:auth:disconnect-microsoft',
    CONNECT_CALDAV: 'imokecal:auth:connect-caldav',
    DISCONNECT_CALDAV: 'imokecal:auth:disconnect-caldav',
    LIST_ACCOUNTS: 'imokecal:auth:list-accounts',
    SET_SYNC_INTERVAL: 'imokecal:auth:set-sync-interval',
    DETACH_ACCOUNT: 'imokecal:auth:detach-account',
    PROVIDER_STATUS: 'imokecal:auth:provider-status',
    GET_OAUTH_CLIENT: 'imokecal:auth:get-oauth-client',
    SAVE_OAUTH_CLIENT: 'imokecal:auth:save-oauth-client',
    CLEAR_OAUTH_CLIENT: 'imokecal:auth:clear-oauth-client'
  },
  CONNECTIONS: {
    LIST_REUSABLE: 'imokecal:connections:list-reusable',
    REUSE: 'imokecal:connections:reuse'
  },
  SYNC: {
    TRIGGER_NOW: 'imokecal:sync:trigger-now',
    GET_STATUS: 'imokecal:sync:get-status',
    /** main -> renderer, one of the two push channels (with REMINDERS.CHANGED);
     *  everything else is invoke/handle. Sent after a background sync that
     *  actually changed rows. */
    CHANGED: 'imokecal:sync:changed'
  },
  REMINDERS: {
    LIST_ACTIVE: 'imokecal:reminders:list-active',
    DISMISS: 'imokecal:reminders:dismiss',
    SNOOZE: 'imokecal:reminders:snooze',
    /** main -> renderer, carrying the new list: a reminder rang, or one was
     *  dismissed, snoozed or ran out. */
    CHANGED: 'imokecal:reminders:changed'
  },
  CALENDAR: {
    LIST: 'imokecal:calendar:list',
    CREATE: 'imokecal:calendar:create',
    SYNOLOGY_ACCOUNTS: 'imokecal:calendar:synology-accounts',
    CREATE_SYNOLOGY: 'imokecal:calendar:create-synology',
    RENAME_SYNOLOGY: 'imokecal:calendar:rename-synology',
    DELETE_SYNOLOGY: 'imokecal:calendar:delete-synology',
    UPDATE: 'imokecal:calendar:update',
    DELETE: 'imokecal:calendar:delete',
    EVENT_COUNT: 'imokecal:calendar:event-count'
  },
  TRAY: {
    ACTION: 'imokecal:tray:action'
  },
  TASKS: {
    SERVERS: 'imokecal:tasks:servers',
    SAVE_SERVER: 'imokecal:tasks:save-server',
    REMOVE_SERVER: 'imokecal:tasks:remove-server',
    LIST: 'imokecal:tasks:list',
    CREATE: 'imokecal:tasks:create',
    UPDATE: 'imokecal:tasks:update',
    DELETE: 'imokecal:tasks:delete',
    SET_COMPLETED: 'imokecal:tasks:set-completed',
    CHANGE_LIST: 'imokecal:tasks:change-list',
    COMPLETION_CHANGED: 'imokecal:tasks:completion-changed'
  },
  EVENT: {
    QUERY_RANGE: 'imokecal:event:query-range',
    GET_BY_ID: 'imokecal:event:get-by-id',
    CREATE: 'imokecal:event:create',
    UPDATE: 'imokecal:event:update',
    DELETE: 'imokecal:event:delete',
    MOVE: 'imokecal:event:move',
    COPY: 'imokecal:event:copy',
    UPDATE_SCOPE: 'imokecal:event:update-scope',
    DELETE_SCOPE: 'imokecal:event:delete-scope',
    UPSERT_EXCEPTION: 'imokecal:event:upsert-exception',
    MATERIALIZE_LUNAR: 'imokecal:event:materialize-lunar',
    DETACH_LUNAR: 'imokecal:event:detach-lunar',
    SEARCH: 'imokecal:event:search',
    SUGGEST_TITLES: 'imokecal:event:suggest-titles',
    SUGGEST_LOCATIONS: 'imokecal:event:suggest-locations',
    SHARE_ICS: 'imokecal:event:share-ics',
    LIST_CONFLICTS: 'imokecal:event:list-conflicts',
    RESOLVE_CONFLICT: 'imokecal:event:resolve-conflict',
    RESPOND: 'imokecal:event:respond',
    RESTORE: 'imokecal:event:restore'
  },
  ICS: {
    IMPORT: 'imokecal:ics:import',
    EXPORT: 'imokecal:ics:export',
    /** Files the OS asked imokecal to open ("Open with", a double-click, a drop
     *  on the launcher), waiting for the renderer to collect them. */
    TAKE_OPENED: 'imokecal:ics:take-opened',
    /** Main -> renderer: an opened file is waiting. */
    FILE_OPENED: 'imokecal:ics:file-opened'
  },
  SCREENSHOT: {
    SAVE: 'imokecal:screenshot:save',
    SHOW_SAVED: 'imokecal:screenshot:show-saved'
  },
  HOLIDAYS: {
    SUBSCRIBE: 'imokecal:holidays:subscribe',
    UNSUBSCRIBE: 'imokecal:holidays:unsubscribe'
  },
  SUBSCRIPTIONS: {
    LIST_OUTLOOK: 'imokecal:subscriptions:list-outlook',
    ADD_OUTLOOK: 'imokecal:subscriptions:add-outlook',
    ADD: 'imokecal:subscriptions:add',
    REFRESH: 'imokecal:subscriptions:refresh'
  }
} as const

export type { AppLocale } from './settings-contract'

export interface DetachAccountResult {
  success: boolean
  /** Calendars converted to local ownership. */
  calendarCount: number
  /** Events kept (none are deleted by detaching). */
  eventCount: number
  message?: string
}

export interface BackupResult {
  success: boolean
  /** Absolute path of the snapshot that was written. */
  filePath?: string
  /** Size of the snapshot in bytes. */
  byteSize?: number
  message?: string
}

export interface IcsImportResult {
  success: boolean
  importedCount: number
  errorCount: number
  message?: string
}

export const LOCAL_OUTLOOK_SOURCE_PREFIX = 'outlook-local://'

export interface LocalOutlookCalendar {
  id: string
  name: string
  email: string
}

export interface ScreenshotBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface ScreenshotResult {
  saved: boolean
  fileName?: string
}

export interface IcsExportResult {
  success: boolean
  /** Where the calendar was saved. */
  filePath?: string
  /** 'cancelled' when the save dialog was dismissed. */
  message?: string
}

/** An .ics file the OS handed to imokecal, read and waiting to be imported. */
export interface OpenedIcsFile {
  name: string
  content: string
}

export interface RestoreResult {
  success: boolean
  /** 'cancelled', or why the file was refused: 'notDatabase' (not a readable
   *  SQLite file), 'notImokecal' (no imokecal tables) or 'newer' (made by a newer
   *  imokecal than this one). On success the app restarts instead of answering. */
  message?: string
}

/** Whether this build can sign in to Google and Microsoft: an official build
 *  carries the OAuth client ids, a build from source needs its own. */
export interface ProviderStatus {
  google: boolean
  microsoft: boolean
}

/** A reminder that has rung and is still waiting for the user. */
export interface ActiveReminder {
  /** The occurrence id: one entry per occurrence, however many reminders it has. */
  key: string
  occurrence: ExpandedOccurrence
}

export interface ConnectCalDavInput {
  provider: 'nextcloud' | 'icloud' | 'synology' | 'generic'
  serverUrl?: string
  username: string
  password: string
  name?: string
}

export type ConnectionWorkspace = 'calendar' | 'tasks'

export interface ReusableConnection {
  id: string
  name: string
  username: string
  host: string
}

export type TrayAction = 'agenda' | 'calendar' | 'quit' | 'dismiss'

export interface ImokecalAPI {
  network: {
    getProxy: () => Promise<NetworkProxyState>
    saveProxy: (input: NetworkProxyInput) => Promise<NetworkProxySaveResult>
    testProxy: (input: NetworkProxyInput) => Promise<NetworkProxyTestResult>
  }
  app: {
    getVersion: () => Promise<string>
    checkUpdate: () => Promise<void>
    getLocale: () => Promise<AppLocale>
    setLocale: (locale: AppLocale) => Promise<boolean>
    getPlatform: () => Promise<string>
    /** null when cancelled; `tooLarge` for a picture that cannot be brought under the cap. */
    pickBackgroundImage: () => Promise<{ dataUrl: string } | { tooLarge: true } | null>
    /** Write a consistent snapshot of the whole database to a file the user picks. */
    backupDatabase: () => Promise<BackupResult>
    /** Replace the database with a backup the user picks, then restart. The
     *  current data is saved next to it first. */
    restoreDatabase: () => Promise<RestoreResult>
    /** Show the main process's log file in the file manager (its folder when
     *  nothing has been logged yet). False when there is no log to show. */
    showLogFile: () => Promise<boolean>
    /** Quit for real - closing the window only hides imokecal in the tray. */
    quit: () => Promise<void>
  }
  tray: {
    action: (action: TrayAction) => Promise<void>
  }
  settings: {
    getAll: () => Promise<AppSettings>
    get: <K extends keyof AppSettings>(key: K) => Promise<AppSettings[K]>
    set: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => Promise<boolean>
  }
  auth: {
    connectGoogle: () => Promise<{ success: boolean; account?: CalendarAccount; message?: string }>
    disconnectGoogle: (accountId: string) => Promise<boolean>
    connectMicrosoft: () => Promise<{ success: boolean; account?: CalendarAccount; message?: string }>
    disconnectMicrosoft: (accountId: string) => Promise<boolean>
    connectCalDav: (input: ConnectCalDavInput) => Promise<{ success: boolean; account?: CalendarAccount; message?: string }>
    disconnectCalDav: (accountId: string) => Promise<boolean>
    listAccounts: () => Promise<CalendarAccount[]>
    setSyncInterval: (accountId: string, key: CalendarSyncIntervalKey, minutes: number) => Promise<void>
    /** Keep this account's calendars and events but sever the provider link,
     *  turning them into ordinary local data. */
    detachAccount: (accountId: string) => Promise<DetachAccountResult>
    providerStatus: () => Promise<ProviderStatus>
    /** What the renderer may know of a provider's client; never its secret. */
    oauthClient: (provider: OAuthProvider) => Promise<OAuthClientInfo>
    /** Throws when the details are invalid or there is no keyring to encrypt them with. */
    saveOAuthClient: (provider: OAuthProvider, client: OAuthClientForm) => Promise<void>
    clearOAuthClient: (provider: OAuthProvider) => Promise<void>
  }
  connections: {
    listReusable: (target: ConnectionWorkspace) => Promise<ReusableConnection[]>
    reuse: (target: ConnectionWorkspace, sourceId: string) => Promise<string>
  }
  sync: {
    /** Sync all configured sources, or one remote account or online subscription. */
    triggerNow: (sourceId?: string) => Promise<SyncResult>
    getStatus: () => Promise<SyncStatus>
    /** Fires when a background sync changed the database. Returns an unsubscribe. */
    onChanged: (callback: () => void) => () => void
  }
  reminders: {
    listActive: () => Promise<ActiveReminder[]>
    dismiss: (key: string) => Promise<void>
    /** Take it off screen and ring it again in `minutes`. */
    snooze: (key: string, minutes: number) => Promise<void>
    onChanged: (callback: (active: ActiveReminder[]) => void) => () => void
  }
  calendars: {
    list: () => Promise<Calendar[]>
    create: (data: { name: string; color: string }) => Promise<Calendar>
    synologyAccounts: () => Promise<Pick<CalendarAccount, 'id' | 'name' | 'email'>[]>
    createSynology: (accountId: string, data: { name: string; color: string }) => Promise<void>
    renameSynology: (id: string, name: string) => Promise<void>
    deleteSynology: (id: string) => Promise<SynologyCalendarDeleteResult>
    update: (id: string, data: Partial<Pick<Calendar, 'name' | 'color' | 'isVisible'>>) => Promise<Calendar>
    /** Remove a calendar and its events, or with `moveEventsTo`, after moving
     *  its events there (a calendar on this computer only). The default
     *  calendar moves on when it is the one removed. */
    delete: (id: string, options?: { moveEventsTo?: string }) => Promise<boolean>
    /** The events a calendar holds, for asking what should happen to them. */
    eventCount: (id: string) => Promise<number>
  }
  tasks: {
    servers: () => Promise<TaskServer[]>
    saveServer: (input: TaskServerInput) => Promise<TaskServer>
    removeServer: (id: string) => Promise<void>
    list: (accountId: string) => Promise<CalDavTaskList[]>
    create: (accountId: string, input: CreateTaskInput) => Promise<CalDavTask>
    update: (accountId: string, id: string, input: UpdateTaskInput) => Promise<TaskUpdateResult>
    delete: (accountId: string, id: string) => Promise<TaskDeleteResult>
    setCompleted: (accountId: string, id: string, completed: boolean) => Promise<TaskUpdateResult>
    onCompletionChanged: (callback: (accountId: string) => void) => () => void
    changeList: (accountId: string, change: CalDavTaskListChange) => Promise<void>
  }
  events: {
    queryRange: (calendarIds: string[], startUtc: string, endUtc: string) => Promise<ExpandedOccurrence[]>
    getById: (id: string) => Promise<{ event: CalendarEvent; exceptions: EventException[] } | null>
    create: (input: CreateEventInput) => Promise<CalendarEvent>
    update: (id: string, input: UpdateEventInput) => Promise<CalendarEvent>
    delete: (id: string) => Promise<boolean>
    move: (input: MoveEventInput) => Promise<CalendarEvent>
    copy: (input: CopyEventInput) => Promise<CalendarEvent>
    updateScope: (input: UpdateRecurringScopeInput) => Promise<boolean>
    deleteScope: (input: DeleteRecurringScopeInput) => Promise<boolean>
    upsertException: (exception: Omit<EventException, 'id' | 'createdAt' | 'updatedAt'>) => Promise<EventException>
    materializeLunar: (input: MaterializeLunarInput) => Promise<{ count: number }>
    detachLunar: (input: DetachLunarInput) => Promise<{ count: number }>
    search: (query: string, limit?: number) => Promise<EventSearchResult[]>
    /** Ranked title autocomplete for the event editor, with the calendar each
     *  title normally lives on. */
    suggestTitles: (options: SuggestTitlesOptions) => Promise<TitleSuggestion[]>
    /** The places used before that match what is typed in the editor's
     *  Location field, the ones used lately and often first. None for an
     *  empty `query`. */
    suggestLocations: (options: { query: string; limit?: number }) => Promise<LocationSuggestion[]>
    shareIcs: (eventId: string) => Promise<{ success: boolean; filePath?: string; icsContent?: string; message?: string }>
    listConflicts: () => Promise<SyncConflict[]>
    resolveConflict: (eventId: string, resolution: 'keepMine' | 'keepTheirs') => Promise<boolean>
    /** Answer an invitation; the reply reaches the organizer on the next sync. */
    respond: (eventId: string, response: RsvpResponse) => Promise<CalendarEvent>
    /** Undo a delete from a snapshot taken by `getById` before it. With
     *  `occurrenceStartUtc`, only that one deleted occurrence comes back. */
    restore: (
      snapshot: { event: CalendarEvent; exceptions: EventException[] },
      occurrenceStartUtc?: string
    ) => Promise<CalendarEvent>
  }
  ics: {
    importIcs: (targetCalendarId: string, icsContent: string) => Promise<IcsImportResult>
    /** Save a calendar as an .ics file where the user picks. */
    exportIcs: (calendarId: string) => Promise<IcsExportResult>
    /** Collect the .ics files the OS opened imokecal with since the last call. */
    takeOpenedFiles: () => Promise<OpenedIcsFile[]>
    /** Fires when an opened file is waiting. Returns an unsubscribe. */
    onFileOpened: (callback: () => void) => () => void
  },
  screenshot: {
    save: (suggestedName: string, bounds: ScreenshotBounds) => Promise<ScreenshotResult>
    showSaved: () => Promise<boolean>
  }
  holidays: {
    subscribe: (type: HolidayCalendarOption) => Promise<{ calendarId: string; count: number }>
    unsubscribe: (type: HolidayCalendarOption) => Promise<boolean>
  }
  /** Calendars subscribed to by .ics / webcal link. Removing one is deleting
   *  the calendar (`calendars.delete`). */
  subscriptions: {
    listOutlook: () => Promise<LocalOutlookCalendar[]>
    addOutlook: (storeId: string) => Promise<Calendar>
    add: (url: string, name?: string) => Promise<Calendar>
    /** Fetch the feed now; resolves to how many events it stored. */
    refresh: (calendarId: string) => Promise<number>
  }
}
