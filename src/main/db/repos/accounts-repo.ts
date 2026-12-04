import type { CalendarAccount } from '@shared/event-model'
import { isCalendarSyncIntervalMinutes, type CalendarSyncIntervalKey } from '@shared/settings-contract'
import type { ISqliteDatabase } from '../sqlite-driver'

type AccountType = CalendarAccount['type']
export type AccountFilter = string | ReadonlySet<string>

const INTERVAL_COLUMN = {
  calendarForegroundSyncIntervalMinutes: 'sync_foreground_minutes',
  calendarBackgroundSyncIntervalMinutes: 'sync_background_minutes'
} as const
const SELECT_ACCOUNT = `SELECT a.*, i.sync_foreground_minutes, i.sync_background_minutes
  FROM accounts a LEFT JOIN account_sync_intervals i ON i.account_id = a.id`

interface AccountRow {
  id: string
  type: AccountType
  name: string
  email: string | null
  is_active: number
  created_at: string
  updated_at: string
  sync_foreground_minutes: number | null
  sync_background_minutes: number | null
}

export interface AccountUpsert {
  id: string
  type: AccountType
  name: string
  email?: string
}

function toAccount(row: AccountRow): CalendarAccount {
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    email: row.email ?? undefined,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(isCalendarSyncIntervalMinutes(row.sync_foreground_minutes) && {
      calendarForegroundSyncIntervalMinutes: row.sync_foreground_minutes
    }),
    ...(isCalendarSyncIntervalMinutes(row.sync_background_minutes) && {
      calendarBackgroundSyncIntervalMinutes: row.sync_background_minutes
    })
  }
}

/** The `accounts` table. Removing an account is `detachAccount()`, which has
 *  to re-home its calendars first (the foreign key cascades). */
export class AccountsRepo {
  constructor(private db: ISqliteDatabase) {}

  list(): CalendarAccount[] {
    return this.db.prepare(`${SELECT_ACCOUNT} ORDER BY a.created_at, a.id`).all<AccountRow>().map(toAccount)
  }

  /** Connected accounts, of one provider when `type` is given. */
  listActive(type?: AccountType, filter?: AccountFilter): CalendarAccount[] {
    const rows = type
      ? this.db.prepare(`${SELECT_ACCOUNT} WHERE a.is_active = 1 AND a.type = ? ORDER BY a.created_at, a.id`).all<AccountRow>(type)
      : this.db.prepare(`${SELECT_ACCOUNT} WHERE a.is_active = 1 ORDER BY a.created_at, a.id`).all<AccountRow>()
    if (typeof filter === 'string' && filter) return rows.filter(({ id }) => id === filter).map(toAccount)
    if (filter && typeof filter !== 'string') return rows.filter(({ id }) => filter.has(id)).map(toAccount)
    return rows.map(toAccount)
  }

  get(id: string): CalendarAccount | undefined {
    const row = this.db.prepare(`${SELECT_ACCOUNT} WHERE a.id = ?`).get<AccountRow>(id)
    return row ? toAccount(row) : undefined
  }

  /** Add the account, or refresh its name and address and mark it connected
   *  again; a reconnect keeps when it was first added. */
  upsert(input: AccountUpsert, now = new Date().toISOString()): CalendarAccount {
    this.db
      .prepare(
        `INSERT INTO accounts (id, type, name, email, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, email = excluded.email, is_active = 1, updated_at = excluded.updated_at`
      )
      .run(input.id, input.type, input.name, input.email ?? null, now, now)
    return this.get(input.id)!
  }

  /** Stop syncing the account; its calendars stay where they are. */
  deactivate(id: string, now = new Date().toISOString()): void {
    this.db.prepare('UPDATE accounts SET is_active = 0, updated_at = ? WHERE id = ?').run(now, id)
  }

  setSyncInterval(id: string, key: CalendarSyncIntervalKey, minutes: number): boolean {
    const column = INTERVAL_COLUMN[key]
    const result = this.db.prepare(`INSERT INTO account_sync_intervals (account_id, ${column})
      SELECT id, ? FROM accounts WHERE id = ? AND type <> 'local'
      ON CONFLICT(account_id) DO UPDATE SET ${column} = excluded.${column}`).run(minutes, id)
    return result.changes > 0
  }

  /** Which CalDAV account holds each of these calendars, for those one does
   *  (a CalDAV calendar's id is its absolute URL). */
  calDavHolders(calendarIds: readonly string[]): Map<string, string> {
    const query = this.db.prepare(
      `SELECT a.id FROM calendars c JOIN accounts a ON a.id = c.account_id
       WHERE c.id = ? AND a.type = 'caldav'`
    )
    const holders = new Map<string, string>()
    for (const calendarId of calendarIds) {
      const row = query.get<{ id: string }>(calendarId)
      if (row) holders.set(calendarId, row.id)
    }
    return holders
  }

  /** Hand calendars to another account, events and sync state included (both
   *  hang off the calendar's id, which does not change). */
  moveCalendars(calendarIds: readonly string[], toAccountId: string, now = new Date().toISOString()): void {
    const move = this.db.prepare('UPDATE calendars SET account_id = ?, updated_at = ? WHERE id = ?')
    this.db.transaction(() => {
      for (const calendarId of calendarIds) move.run(toAccountId, now, calendarId)
    })()
  }
}
