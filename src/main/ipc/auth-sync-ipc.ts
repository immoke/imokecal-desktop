import { ipcMain } from 'electron'
import { IPC_CHANNELS, type ConnectionWorkspace, type ConnectCalDavInput, type ProviderStatus, type ReusableConnection } from '@shared/ipc-contract'
import { isOAuthProvider, type OAuthClientInfo, type OAuthProvider } from '@shared/oauth-client'
import { getDatabase } from '../db/database'
import { GoogleOAuthManager } from '../oauth/google-oauth'
import { MicrosoftOAuthManager } from '../oauth/microsoft-oauth'
import { activeOAuthClient, oauthClientInfo, saveOAuthClient } from '../oauth/oauth-clients'
import { SecureStore } from '../secure-store'
import { normalizeCalDavUrl, defaultCalDavName, isSynologyCalDav, isSynologyTaskInbox, sendsPasswordInClear } from '../sync/caldav-discover'
import { CalDavAdapter, type CalDavCredentials } from '../sync/caldav-adapter'
import { resolveCalDavAccount } from '../sync/caldav-account-id'
import { SyncWorker, type SyncOAuthClients } from '../sync/sync-worker'
import { describeError } from '../sync/http'
import { AccountsRepo } from '../db/repos/accounts-repo'
import { CalendarsRepo } from '../db/repos/calendars-repo'
import { detachAccount } from '../db/repos/detach-account'
import { removeCalendar } from '../db/repos/remove-calendar'
import { settleDefaultCalendar } from '../db/repos/default-calendar'
import { SyncStateRepo } from '../db/repos/sync-state-repo'
import type { CalendarAccount } from '@shared/event-model'
import { isCalendarSyncIntervalKey, isCalendarSyncIntervalMinutes } from '@shared/settings-contract'
import { listTaskServerSignIns, saveTaskServer } from '../task-servers'
import { createSynologyEventCalendar, deleteSynologyEventCalendar, updateSynologyEventCalendar } from '../sync/synology-calendars'

let syncWorkerInstance: SyncWorker | null = null

export function getSyncWorker(): SyncWorker | null {
  return syncWorkerInstance
}

function initSync(oauthClients: () => SyncOAuthClients): void {
  syncWorkerInstance = new SyncWorker(getDatabase(), oauthClients)
  syncWorkerInstance.start()
}

function requireOAuthProvider(provider: unknown): OAuthProvider {
  if (!isOAuthProvider(provider)) throw new Error(`Unknown sign-in provider: ${String(provider)}`)
  return provider
}

interface SavedConnection {
  id: string
  name: string
  address: URL
  username: string
  password: string
  synology?: boolean
}

function connectionAddress(raw: string): URL | undefined {
  const url = URL.parse(raw)
  if (url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password &&
    !url.search && !url.hash && !sendsPasswordInClear(url.href)) return url
  return undefined
}

function sameConnection(a: SavedConnection, b: SavedConnection): boolean {
  return a.username === b.username && a.address.origin === b.address.origin
}

function requireWorkspace(value: unknown): ConnectionWorkspace {
  if (value !== 'calendar' && value !== 'tasks') throw new Error('Invalid connection workspace')
  return value
}

export function registerAuthSyncIpcHandlers(): void {
  const db = getDatabase()
  const googleOAuth = new GoogleOAuthManager(db)
  const msOAuth = new MicrosoftOAuthManager(db)
  const secureStore = new SecureStore(db)
  const accounts = new AccountsRepo(db)
  const calendarsRepo = new CalendarsRepo(db)
  const deletingCalendars = new Set<string>()

  const calendarConnections = (): SavedConnection[] => accounts.listActive('caldav').flatMap((account) => {
    const credentials = secureStore.getToken<CalDavCredentials>(account.id)
    if (!credentials || typeof credentials.url !== 'string' || !credentials.username || !credentials.password) return []
    const address = connectionAddress(credentials.url)
    if (!address) return []
    const synology = isSynologyCalDav(address, credentials.username, credentials.provider)
    return [{ id: account.id, name: account.name, address, username: credentials.username, password: credentials.password, synology }]
  })
  const taskConnections = (): SavedConnection[] => listTaskServerSignIns().flatMap((server) => {
    const address = connectionAddress(server.homeUrl)
    return address && server.username && server.password
      ? [{ id: server.id, name: server.name, address, username: server.username, password: server.password }]
      : []
  })

  const cachedInboxRows = db.prepare("SELECT id, account_id FROM calendars WHERE lower(rtrim(id, '/')) GLOB '*/home_todo'")
    .all<{ id: string; account_id: string }>()
  if (cachedInboxRows.length) {
    const synologyAccounts = new Set(calendarConnections().filter((account) => account.synology).map((account) => account.id))
    const states = new SyncStateRepo(db)
    let changed = false
    for (const row of cachedInboxRows) {
      if (synologyAccounts.has(row.account_id) && states.markCalDavCalendarMissing(row.id, row.account_id)) changed = true
    }
    if (changed) settleDefaultCalendar(db)
  }

  if (!syncWorkerInstance) {
    initSync(() => ({
      google: activeOAuthClient(secureStore, 'google'),
      microsoft: activeOAuthClient(secureStore, 'microsoft')
    }))
  }

  ipcMain.removeHandler(IPC_CHANNELS.AUTH.CONNECT_GOOGLE)
  ipcMain.removeHandler(IPC_CHANNELS.AUTH.DISCONNECT_GOOGLE)
  ipcMain.removeHandler(IPC_CHANNELS.AUTH.CONNECT_MICROSOFT)
  ipcMain.removeHandler(IPC_CHANNELS.AUTH.DISCONNECT_MICROSOFT)
  ipcMain.removeHandler(IPC_CHANNELS.AUTH.CONNECT_CALDAV)
  ipcMain.removeHandler(IPC_CHANNELS.AUTH.DISCONNECT_CALDAV)
  ipcMain.removeHandler(IPC_CHANNELS.AUTH.LIST_ACCOUNTS)
  ipcMain.removeHandler(IPC_CHANNELS.AUTH.SET_SYNC_INTERVAL)
  ipcMain.removeHandler(IPC_CHANNELS.AUTH.DETACH_ACCOUNT)
  ipcMain.removeHandler(IPC_CHANNELS.AUTH.PROVIDER_STATUS)
  ipcMain.removeHandler(IPC_CHANNELS.AUTH.GET_OAUTH_CLIENT)
  ipcMain.removeHandler(IPC_CHANNELS.AUTH.SAVE_OAUTH_CLIENT)
  ipcMain.removeHandler(IPC_CHANNELS.AUTH.CLEAR_OAUTH_CLIENT)
  ipcMain.removeHandler(IPC_CHANNELS.CALENDAR.SYNOLOGY_ACCOUNTS)
  ipcMain.removeHandler(IPC_CHANNELS.CALENDAR.CREATE_SYNOLOGY)
  ipcMain.removeHandler(IPC_CHANNELS.CALENDAR.RENAME_SYNOLOGY)
  ipcMain.removeHandler(IPC_CHANNELS.CALENDAR.DELETE_SYNOLOGY)
  for (const channel of Object.values(IPC_CHANNELS.CONNECTIONS)) ipcMain.removeHandler(channel)
  ipcMain.removeHandler(IPC_CHANNELS.SYNC.TRIGGER_NOW)
  ipcMain.removeHandler(IPC_CHANNELS.SYNC.GET_STATUS)

  // The account picker asks first, so a copy without an OAuth client says
  // so up front and leads to the form, instead of failing in the browser.
  ipcMain.handle(IPC_CHANNELS.AUTH.PROVIDER_STATUS, (): ProviderStatus => ({
    google: activeOAuthClient(secureStore, 'google') !== null,
    microsoft: activeOAuthClient(secureStore, 'microsoft') !== null
  }))

  ipcMain.handle(IPC_CHANNELS.AUTH.GET_OAUTH_CLIENT, (_event, provider: unknown): OAuthClientInfo =>
    oauthClientInfo(secureStore, requireOAuthProvider(provider))
  )

  ipcMain.handle(IPC_CHANNELS.AUTH.SAVE_OAUTH_CLIENT, (_event, provider: unknown, client: unknown) => {
    saveOAuthClient(secureStore, requireOAuthProvider(provider), client)
  })

  ipcMain.handle(IPC_CHANNELS.AUTH.CLEAR_OAUTH_CLIENT, (_event, provider: unknown) => {
    secureStore.deleteOAuthClient(requireOAuthProvider(provider))
  })

  // Google OAuth
  ipcMain.handle(IPC_CHANNELS.AUTH.CONNECT_GOOGLE, async () => {
    try {
      const client = activeOAuthClient(secureStore, 'google')
      if (!client) return { success: false, message: "Google sign-in isn't configured." }

      const result = await googleOAuth.startAuthFlow(client.clientId, client.clientSecret)
      if (syncWorkerInstance) {
        syncWorkerInstance.syncChange().catch(() => {})
      }
      return { success: true, account: result.account }
    } catch (err) {
      return { success: false, message: describeError(err) }
    }
  })

  ipcMain.handle(IPC_CHANNELS.AUTH.DISCONNECT_GOOGLE, (_event, accountId: string) => {
    try {
      googleOAuth.disconnectAccount(accountId)
      return true
    } catch {
      return false
    }
  })

  // Microsoft OAuth
  ipcMain.handle(IPC_CHANNELS.AUTH.CONNECT_MICROSOFT, async () => {
    try {
      const client = activeOAuthClient(secureStore, 'microsoft')
      if (!client) return { success: false, message: "Microsoft sign-in isn't configured." }

      const result = await msOAuth.startAuthFlow(client.clientId, client.clientSecret)
      if (syncWorkerInstance) {
        syncWorkerInstance.syncChange().catch(() => {})
      }
      return { success: true, account: result.account }
    } catch (err) {
      return { success: false, message: describeError(err) }
    }
  })

  ipcMain.handle(IPC_CHANNELS.AUTH.DISCONNECT_MICROSOFT, (_event, accountId: string) => {
    try {
      msOAuth.disconnectAccount(accountId)
      return true
    } catch {
      return false
    }
  })

  async function connectCalDav(input: ConnectCalDavInput, reused?: SavedConnection): Promise<CalendarAccount> {
    if (!secureStore.isAvailable()) {
      throw new Error('OS Keyring encryption is unavailable. Cannot store credentials securely.')
    }
    const normalizedUrl = reused?.address.href ?? normalizeCalDavUrl(input.provider, input.serverUrl, input.username)
    if (sendsPasswordInClear(normalizedUrl)) {
      throw new Error('Use https:// for this server: on http:// the password would cross the internet unencrypted')
    }
    const adapter = new CalDavAdapter({ url: normalizedUrl, username: input.username, password: input.password })
    const found = await adapter.locateCalendarHome(true)
    // Discover the event collections before copying a task login. A server
    // must never nominate a different origin to receive an existing password.
    if (reused && connectionAddress(found.url)?.origin !== reused.address.origin) {
      throw new Error('The saved connection resolved to a different server')
    }
    const synology = isSynologyCalDav(new URL(found.url), input.username, input.provider)
    const calendars = found.calendars.filter((calendar) => {
      const address = connectionAddress(calendar.href)
      const taskOnly = calendar.supportsTasks === true && calendar.supportsEvents === false
      return !taskOnly && (!reused || address?.origin === reused.address.origin && calendar.supportsEvents !== false) &&
        !(synology && address && isSynologyTaskInbox(address))
    })
    if (calendars.length === 0) throw new Error(`No calendars found at ${normalizedUrl}`)

    if (reused) {
      const existing = calendarConnections().find((connection) => sameConnection(connection, reused))
      if (existing) return accounts.get(existing.id)!
    }
    const { accountId, takeOver } = resolveCalDavAccount(
      { homeUrl: found.url, username: input.username, calendarIds: calendars.map((calendar) => calendar.href) },
      accounts, (id) => secureStore.getToken<CalDavCredentials>(id)
    )
    const displayName = input.name?.trim() || defaultCalDavName(input.provider, normalizedUrl)
    const account = db.transaction(() => {
      secureStore.storeToken(accountId, {
        url: found.url, username: input.username, password: input.password, provider: input.provider
      })
      const saved = accounts.upsert({ id: accountId, type: 'caldav', name: displayName, email: input.username })
      accounts.moveCalendars(takeOver, accountId)
      return saved
    })()
    if (reused) syncWorkerInstance?.syncNow(accountId).catch(() => {})
    else syncWorkerInstance?.syncChange().catch(() => {})
    return account
  }

  ipcMain.handle(IPC_CHANNELS.AUTH.CONNECT_CALDAV, async (_event, input: ConnectCalDavInput) => {
    try {
      return { success: true, account: await connectCalDav(input) }
    } catch (err) {
      return { success: false, message: describeError(err) }
    }
  })

  ipcMain.handle(IPC_CHANNELS.CONNECTIONS.LIST_REUSABLE, (_event, value: unknown): ReusableConnection[] => {
    const target = requireWorkspace(value)
    const calendars = calendarConnections()
    const tasks = taskConnections()
    const sources = target === 'tasks' ? calendars.filter((connection) => connection.synology) : tasks
    const configured = target === 'tasks' ? tasks : calendars
    return sources.filter((source) => !configured.some((connection) => sameConnection(connection, source)))
      .map(({ id, name, username, address }) => ({ id, name, username, host: address.host }))
  })

  ipcMain.handle(IPC_CHANNELS.CONNECTIONS.REUSE, async (_event, value: unknown, sourceId: unknown): Promise<string> => {
    const target = requireWorkspace(value)
    if (typeof sourceId !== 'string') throw new Error('Invalid connection ID')
    const from = target === 'tasks' ? calendarConnections().filter((connection) => connection.synology) : taskConnections()
    const source = from.find((connection) => connection.id === sourceId)
    if (!source) throw new Error('The saved connection is no longer available')
    const configured = target === 'tasks' ? taskConnections() : calendarConnections()
    const existing = configured.find((connection) => sameConnection(connection, source))
    if (existing) return existing.id

    const { name, username, password, address } = source
    try {
      const saved = target === 'tasks'
        ? await saveTaskServer({ name, username, password, serverUrl: address.href }, true)
        : await connectCalDav({ provider: 'synology', name, username, password }, source)
      return saved.id
    } catch {
      // Keep a server's response out of this IPC result when using a saved secret.
      throw new Error('Could not reuse the saved connection')
    }
  })

  ipcMain.handle(IPC_CHANNELS.AUTH.DISCONNECT_CALDAV, (_event, accountId: string) => {
    try {
      secureStore.deleteToken(accountId)
      accounts.deactivate(accountId)
      return true
    } catch {
      return false
    }
  })

  // Accounts & Sync
  ipcMain.handle(IPC_CHANNELS.AUTH.LIST_ACCOUNTS, (): CalendarAccount[] => accounts.list())
  ipcMain.handle(IPC_CHANNELS.AUTH.SET_SYNC_INTERVAL, (_event, id: unknown, key: unknown, minutes: unknown) => {
    if (typeof id !== 'string' || !isCalendarSyncIntervalKey(key) || !isCalendarSyncIntervalMinutes(minutes)) {
      throw new Error('Invalid calendar sync interval')
    }
    if (!accounts.setSyncInterval(id, key, minutes)) throw new Error('Calendar account is unavailable')
    syncWorkerInstance?.reloadPollingIntervals()
  })
  ipcMain.handle(IPC_CHANNELS.CALENDAR.SYNOLOGY_ACCOUNTS, () =>
    calendarConnections().filter((connection) => connection.synology)
      .map(({ id, name, username }) => ({ id, name, email: username }))
  )
  ipcMain.handle(IPC_CHANNELS.CALENDAR.CREATE_SYNOLOGY, async (_event, accountId: unknown, input: unknown) => {
    if (typeof accountId !== 'string' || typeof input !== 'object' || input === null) {
      throw new Error('Invalid new calendar')
    }
    const { name, color } = input as Record<string, unknown>
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 120 ||
      typeof color !== 'string' || !/^#[a-f\d]{6}$/i.test(color)) {
      throw new Error('Invalid calendar name or colour')
    }
    const connection = calendarConnections().find((item) => item.synology && item.id === accountId)
    if (!connection) throw new Error('The Synology account is no longer connected')
    const { address, username, password } = connection
    await createSynologyEventCalendar({ url: address.href, username, password }, { name: name.trim(), color: color.toUpperCase() })
    // Refresh the existing CalDAV collections after the server has accepted the create.
    // A later sync failure must not turn a successful create into a retry.
    syncWorkerInstance?.syncNow(accountId).catch(() => {})
  })

  function requireSynologyCalendar(id: unknown) {
    const calendar = typeof id === 'string' ? calendarsRepo.getCalendarById(id) : null
    if (!calendar || calendar.isReadOnly || calendar.subscriptionUrl || calendar.holidayType) {
      throw new Error('This calendar cannot be managed on Synology')
    }
    const connection = calendarConnections().find((item) => item.synology && item.id === calendar.accountId)
    if (!connection || connectionAddress(calendar.id)?.origin !== connection.address.origin) {
      throw new Error('The Synology calendar does not belong to a connected account')
    }
    return { calendar, connection }
  }

  ipcMain.handle(IPC_CHANNELS.CALENDAR.RENAME_SYNOLOGY, async (_event, id: unknown, value: unknown) => {
    const name = typeof value === 'string' ? value.trim() : ''
    if (!name || name.length > 120) throw new Error('Invalid calendar name')
    const { calendar, connection } = requireSynologyCalendar(id)
    const { address, username, password } = connection
    if (await updateSynologyEventCalendar({ url: address.href, username, password }, calendar.id, { name }) === 'refused') {
      throw new Error('Synology did not identify a calendar this account can rename')
    }
    await syncWorkerInstance?.syncNow(connection.id).catch(() => {})
    if (calendarsRepo.getCalendarById(calendar.id)?.accountId === connection.id) {
      calendarsRepo.updateCalendar(calendar.id, { name })
    }
  })

  ipcMain.handle(IPC_CHANNELS.CALENDAR.DELETE_SYNOLOGY, async (_event, id: unknown) => {
    const { calendar, connection } = requireSynologyCalendar(id)
    if (deletingCalendars.has(calendar.id)) throw new Error('This calendar is already being deleted')
    deletingCalendars.add(calendar.id)
    try {
      const { address, username, password } = connection
      const outcome = await deleteSynologyEventCalendar({ url: address.href, username, password }, calendar.id)
      if (!outcome.success) return outcome
      // Finish any in-flight pull before removing the cache so it cannot reinsert the deleted collection.
      await syncWorkerInstance?.syncNow(connection.id).catch(() => {})
      const current = db.prepare('SELECT account_id FROM calendars WHERE id = ?').get<{ account_id: string }>(calendar.id)
      if (current?.account_id === connection.id) removeCalendar(db, calendar.id)
      return outcome
    } finally {
      deletingCalendars.delete(calendar.id)
    }
  })

  // Keep the data, drop the provider. See detachAccount for why the account row
  // can only be deleted after its calendars have been re-homed.
  ipcMain.handle(IPC_CHANNELS.AUTH.DETACH_ACCOUNT, (_event, accountId: string) => {
    // Nothing to sync afterwards - the point is that this data is now local -
    // but the worker should stop polling an account that no longer exists.
    const result = detachAccount(db, accountId)
    // The default may have been one of its calendars, which are local now.
    if (result.success) settleDefaultCalendar(db)
    return result
  })

  ipcMain.handle(IPC_CHANNELS.SYNC.TRIGGER_NOW, async (_event, sourceId?: unknown) => {
    if (sourceId !== undefined && (typeof sourceId !== 'string' || !sourceId)) throw new Error('Invalid sync source ID')
    if (syncWorkerInstance) {
      return await syncWorkerInstance.syncNow(sourceId)
    }
    return { success: false, pulledCount: 0, pushedCount: 0, errorCount: 1, message: 'Sync worker not initialized' }
  })

  ipcMain.handle(IPC_CHANNELS.SYNC.GET_STATUS, () => {
    if (syncWorkerInstance) {
      return syncWorkerInstance.getStatus()
    }
    return {
      isSyncing: false,
      pendingPushesCount: 0,
      connectedAccounts: []
    }
  })
}
