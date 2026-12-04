import type { ISqliteDatabase } from '../db/sqlite-driver'
import { AccountsRepo } from '../db/repos/accounts-repo'
import { CalendarsRepo } from '../db/repos/calendars-repo'
import { SettingsRepo } from '../db/repos/settings-repo'
import { SyncStateRepo } from '../db/repos/sync-state-repo'
import { GoogleSyncEngine } from './google-sync-engine'
import { MicrosoftSyncEngine } from './microsoft-sync-engine'
import { CalDavSyncEngine } from './caldav-sync-engine'
import { refreshDueSubscriptions } from '../subscriptions/ics-subscription'
import { settleDefaultCalendar } from '../db/repos/default-calendar'
import type { SyncStatus, SyncResult } from '@shared/event-model'
import type { OAuthClient } from '@shared/oauth-client'
import { mt } from '../i18n-main'
import { BrowserWindow } from 'electron'
import { IPC_CHANNELS } from '@shared/ipc-contract'
import { log, type LogLevel } from '../log'
import { describeError } from './http'

const MS_PER_MINUTE = 60_000

/**
 * What changed in the accounts' sync errors since the last round, as log
 * lines: an account that started failing, failed differently, or recovered.
 * An account that stays offline is logged once even across repeated polls.
 */
export function accountErrorChanges(
  before: Record<string, string>,
  after: Record<string, string>
): { level: LogLevel; message: string }[] {
  const lines: { level: LogLevel; message: string }[] = []
  for (const [accountId, error] of Object.entries(after)) {
    if (before[accountId] !== error) lines.push({ level: 'warn', message: `Sync: ${accountId} failed: ${error}` })
  }
  for (const accountId of Object.keys(before)) {
    if (!(accountId in after)) lines.push({ level: 'info', message: `Sync: ${accountId} no longer failing` })
  }
  return lines
}

export interface SyncOAuthClients {
  google: OAuthClient | null
  microsoft: OAuthClient | null
}

type ScheduledSync = { accountIds: ReadonlySet<string>; feeds: boolean }
type SyncRequest = { sourceId?: string } | ScheduledSync

interface PollDeadline {
  intervalMs: number
  dueAt: number
}

const emptyRound: SyncResult = { success: true, pulledCount: 0, pushedCount: 0, errorCount: 0 }

export class SyncWorker {
  private googleEngine: GoogleSyncEngine
  private microsoftEngine: MicrosoftSyncEngine
  private caldavEngine: CalDavSyncEngine
  private timer: NodeJS.Timeout | null = null
  /** Kick-off timer from start(); tracked so stop() can cancel it before it
   *  fires a sync against a database the app is in the middle of closing. */
  private startupTimer: NodeJS.Timeout | null = null
  private activeSync: Promise<SyncResult> | null = null
  private changedDuringSync = false
  private lastSyncTime?: string
  private lastError?: string
  /** Accounts the last sync could not reach, by id, and why. */
  private accountErrors: Record<string, string> = {}
  /** A provider's whole sync that threw this round, by provider. */
  private engineErrors: Record<string, string> = {}
  /** The failures last written to the log, so each is logged when it starts,
   *  changes or ends rather than on every poll. */
  private loggedFailures: Record<string, string> = {}

  // A null key is the independent poll for online calendar subscriptions.
  private deadlines = new Map<string | null, PollDeadline>()
  private polling = false
  private isFocused = false

  /** `oauthClients` is asked on every sync, so details saved in the app apply without a restart. */
  constructor(
    private db: ISqliteDatabase,
    private oauthClients: () => SyncOAuthClients
  ) {
    this.googleEngine = new GoogleSyncEngine(db)
    this.microsoftEngine = new MicrosoftSyncEngine(db)
    this.caldavEngine = new CalDavSyncEngine(db)
  }

  /**
   * Start periodic background sync with adaptive polling
   */
  start(): void {
    this.polling = true
    this.reloadPollingIntervals()
    // Initial sync
    if (this.startupTimer) clearTimeout(this.startupTimer)
    this.startupTimer = setTimeout(() => {
      this.startupTimer = null
      this.triggerSync().catch(() => {})
    }, 3000)

  }

  setFocusState(isFocused: boolean): void {
    if (this.isFocused === isFocused) return
    this.isFocused = isFocused
    this.reloadPollingIntervals()
  }

  reloadPollingIntervals(): void {
    if (!this.polling) return
    const key = this.isFocused ? 'calendarForegroundSyncIntervalMinutes' : 'calendarBackgroundSyncIntervalMinutes'
    const fallback = new SettingsRepo(this.db).getSetting(key)
    const now = Date.now()
    const deadlines = new Map<string | null, PollDeadline>()
    const setDeadline = (id: string | null, minutes: number): void => {
      const intervalMs = minutes * MS_PER_MINUTE
      const previous = this.deadlines.get(id)
      deadlines.set(id, previous?.intervalMs === intervalMs ? previous : { intervalMs, dueAt: now + intervalMs })
    }
    setDeadline(null, fallback)
    for (const account of new AccountsRepo(this.db).listActive()) {
      if (account.type !== 'local') setDeadline(account.id, account[key] ?? fallback)
    }
    this.deadlines = deadlines
    this.schedulePoll()
  }

  private schedulePoll(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (!this.polling || this.activeSync) return
    const next = Math.min(...Array.from(this.deadlines.values(), ({ dueAt }) => dueAt))
    this.timer = setTimeout(() => this.poll(), Math.max(0, next - Date.now()))
  }

  private poll(): void {
    this.timer = null
    if (this.activeSync) return // Its completion re-arms the scheduler.
    const now = Date.now()
    const accountIds = new Set<string>()
    let feeds = false
    for (const [id, deadline] of this.deadlines) {
      if (deadline.dueAt > now) continue
      deadline.dueAt = now + deadline.intervalMs
      if (id === null) feeds = true
      else accountIds.add(id)
    }
    if (feeds || accountIds.size) void this.startSync({ accountIds, feeds })
    else this.schedulePoll()
  }

  stop(): void {
    this.polling = false
    this.changedDuringSync = false
    this.deadlines.clear()
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.startupTimer) {
      clearTimeout(this.startupTimer)
      this.startupTimer = null
    }
  }

  /** Contain an engine-level throw so one provider cannot cancel the others. */
  private engineFailure(provider: string, err: unknown): SyncResult {
    const reason = describeError(err)
    const message = `${provider} sync failed: ${reason}`
    this.engineErrors[`${provider} engine`] = reason
    return { success: false, pulledCount: 0, pushedCount: 0, errorCount: 1, message }
  }

  /** A manual request waits for the current round before starting its own. */
  async syncNow(sourceId?: string): Promise<SyncResult> {
    while (this.activeSync) await this.activeSync
    return this.startSync({ sourceId })
  }

  /** Trigger a regular round, keeping the subscription refresh interval. */
  async triggerSync(): Promise<SyncResult> {
    if (this.activeSync) {
      return { success: false, pulledCount: 0, pushedCount: 0, errorCount: 0, message: 'Sync already in progress' }
    }
    return this.startSync()
  }

  /** Coalesce saves during a round into the next full round. */
  syncChange(): Promise<SyncResult> {
    if (!this.activeSync) return this.startSync()
    this.changedDuringSync = true
    return this.activeSync
  }

  private startSync(request?: SyncRequest): Promise<SyncResult> {
    this.activeSync = Promise.resolve().then(async () => {
      try {
        const result = await this.runSync(request)
        while (this.changedDuringSync) {
          this.changedDuringSync = false
          await this.runSync()
        }
        return result
      } finally {
        this.activeSync = null
        this.reloadPollingIntervals()
      }
    })
    return this.activeSync
  }

  private async syncSource(sourceId: string): Promise<SyncResult> {
    const calendar = new CalendarsRepo(this.db).getCalendarById(sourceId)
    if (calendar?.subscriptionUrl) {
      const { pulledCount, errorCount } = await refreshDueSubscriptions(this.db, undefined, { force: true, calendarId: sourceId })
      return { success: errorCount === 0, pulledCount, pushedCount: 0, errorCount }
    }

    const account = new AccountsRepo(this.db).get(sourceId)
    if (!account?.isActive || account.type === 'local') {
      return { success: false, pulledCount: 0, pushedCount: 0, errorCount: 1, message: mt('sync.sourceUnavailable') }
    }

    const { google, microsoft } = this.oauthClients()
    let result: SyncResult
    switch (account.type) {
      case 'caldav':
        result = await this.caldavEngine.syncAll(account.id)
        break
      case 'google':
        result = await this.googleEngine.syncAll(google?.clientId, google?.clientSecret, account.id)
        break
      case 'graph':
        result = await this.microsoftEngine.syncAll(microsoft?.clientId, microsoft?.clientSecret, account.id)
        break
    }
    return { ...result, message: result.accountErrors?.[account.id] }
  }

  private async syncAll(forceSubscriptions: boolean, scheduled?: ScheduledSync): Promise<SyncResult> {
    const accountIds = scheduled?.accountIds
    const providerTypes = scheduled && new Set(new AccountsRepo(this.db).listActive(undefined, accountIds).map(({ type }) => type))
    const runEngine = (provider: string, type: 'google' | 'graph' | 'caldav', run: () => Promise<SyncResult>) => {
      if (providerTypes && !providerTypes.has(type)) return emptyRound
      delete this.engineErrors[`${provider} engine`]
      return run().catch((err) => this.engineFailure(provider, err))
    }
    // A slow or failing provider must not block the others from starting.
    const { google, microsoft } = this.oauthClients()
    const [googleRes, msRes, caldavRes, feedsRes] = await Promise.all([
      runEngine('Google', 'google', () => this.googleEngine.syncAll(google?.clientId, google?.clientSecret, accountIds)),
      runEngine('Microsoft', 'graph', () => this.microsoftEngine.syncAll(microsoft?.clientId, microsoft?.clientSecret, accountIds)),
      runEngine('CalDAV', 'caldav', () => this.caldavEngine.syncAll(accountIds)),
      !scheduled || scheduled.feeds
        ? refreshDueSubscriptions(this.db, undefined, { force: forceSubscriptions }).catch(() => ({ pulledCount: 0, errorCount: 1 }))
        : emptyRound
    ])

    const pulledCount = googleRes.pulledCount + msRes.pulledCount + caldavRes.pulledCount + feedsRes.pulledCount
    const pushedCount = googleRes.pushedCount + msRes.pushedCount + caldavRes.pushedCount
    const errorCount = googleRes.errorCount + msRes.errorCount + caldavRes.errorCount + feedsRes.errorCount
    const previousErrors = accountIds
      ? Object.fromEntries(Object.entries(this.accountErrors).filter(([id]) => !accountIds.has(id)))
      : {}
    this.accountErrors = { ...previousErrors, ...googleRes.accountErrors, ...msRes.accountErrors, ...caldavRes.accountErrors }
    const failures = { ...this.accountErrors, ...this.engineErrors }
    const failureCount = scheduled ? Math.max(errorCount, Object.keys(failures).length) : errorCount
    this.lastError = failureCount > 0 ? `Sync completed with ${failureCount} errors` : undefined
    for (const line of accountErrorChanges(this.loggedFailures, failures)) log(line.level, line.message)
    this.loggedFailures = failures
    return {
      success: errorCount === 0,
      pulledCount,
      pushedCount,
      errorCount,
      calendarListChanged: caldavRes.calendarListChanged
    }
  }

  private async runSync(request?: SyncRequest): Promise<SyncResult> {
    const scheduled = request && 'accountIds' in request ? request : undefined
    const manual = request && 'sourceId' in request ? request : undefined
    try {
      const result = manual?.sourceId === undefined
        ? await this.syncAll(request !== undefined && !scheduled, scheduled)
        : await this.syncSource(manual.sourceId)
      this.lastSyncTime = new Date().toISOString()

      // Sync may discover calendars or change event IDs and subscriptions can
      // change to an empty feed. Reload the windows after each manual round.
      const defaultMoved = settleDefaultCalendar(this.db)
      if ((request && !scheduled) || result.pulledCount > 0 || result.pushedCount > 0 || result.calendarListChanged || defaultMoved) {
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) win.webContents.send(IPC_CHANNELS.SYNC.CHANGED)
        }
      }

      const { pulledCount, pushedCount, errorCount } = result
      const message = result.success
        ? mt('sync.done', { pulled: pulledCount, pushed: pushedCount })
        : result.message || mt('sync.errors', { count: errorCount })
      return { ...result, message }
    } catch (err) {
      const message = describeError(err)
      if (manual?.sourceId === undefined) this.lastError = message
      log('error', `Sync failed: ${message}`)
      return { success: false, pulledCount: 0, pushedCount: 0, errorCount: 1, message }
    }
  }

  /**
   * Query current sync status
   */
  getStatus(): SyncStatus {
    const accounts = new AccountsRepo(this.db).listActive()

    return {
      lastSyncTime: this.lastSyncTime,
      isSyncing: this.activeSync !== null,
      lastError: this.lastError,
      pendingPushesCount: new SyncStateRepo(this.db).countPendingPushes(),
      connectedAccounts: accounts,
      accountErrors: this.accountErrors
    }
  }
}
