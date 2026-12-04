import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { closeDatabase, initDatabase } from '../src/main/db/database'
import { AccountsRepo } from '../src/main/db/repos/accounts-repo'
import { SettingsRepo } from '../src/main/db/repos/settings-repo'
import { CalDavSyncEngine } from '../src/main/sync/caldav-sync-engine'
import { SyncWorker } from '../src/main/sync/sync-worker'

const foreground = 'calendarForegroundSyncIntervalMinutes'
const background = 'calendarBackgroundSyncIntervalMinutes'
let worker: SyncWorker
let accounts: AccountsRepo
let settings: SettingsRepo

beforeEach(() => {
  vi.useFakeTimers()
  const db = initDatabase(':memory:')
  settings = new SettingsRepo(db)
  accounts = new AccountsRepo(db)
  worker = new SyncWorker(db, () => ({ google: null, microsoft: null }))
})

afterEach(() => {
  worker.stop()
  closeDatabase()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const add = (id: string) => accounts.upsert({ id, name: id, type: 'caldav' })
const mockSync = () => vi.spyOn(CalDavSyncEngine.prototype, 'syncAll')
  .mockResolvedValue({ success: true, pulledCount: 0, pushedCount: 0, errorCount: 0 })
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms)

it.each([undefined, 0])('uses five minutes in the background and one minute in foreground with no valid fallback (%s)', async (saved) => {
  if (saved !== undefined) {
    settings.setSetting(foreground, saved)
    settings.setSetting(background, saved)
  }
  add('one')
  const sync = mockSync()
  worker.start()

  await tick(3_000)
  expect(sync).toHaveBeenCalledExactlyOnceWith(undefined)
  sync.mockClear()
  await tick(296_999)
  expect(sync).not.toHaveBeenCalled()
  await tick(1)
  expect(sync).toHaveBeenCalledExactlyOnceWith(new Set(['one']))

  sync.mockClear()
  worker.setFocusState(true)
  await tick(59_999)
  expect(sync).not.toHaveBeenCalled()
  await tick(1)
  expect(sync).toHaveBeenCalledExactlyOnceWith(new Set(['one']))
})

it('polls two accounts independently and reschedules only the edited account', async () => {
  add('one')
  add('two')
  accounts.setSyncInterval('one', background, 2)
  accounts.setSyncInterval('two', background, 3)
  const sync = mockSync()
  worker.start()
  await tick(3_000)
  sync.mockClear()

  await tick(117_000)
  expect(sync).toHaveBeenCalledExactlyOnceWith(new Set(['one']))
  accounts.setSyncInterval('one', background, 3)
  worker.reloadPollingIntervals()
  await tick(60_000)
  expect(sync).toHaveBeenNthCalledWith(2, new Set(['two']))
  await tick(120_000)
  expect(sync).toHaveBeenNthCalledWith(3, new Set(['one']))
  expect(sync).toHaveBeenCalledTimes(3)
})

it('uses the background setting after losing focus and ignores an inactive edit until then', async () => {
  add('one')
  accounts.setSyncInterval('one', foreground, 2)
  const sync = mockSync()
  worker.start()
  worker.setFocusState(true)
  await tick(119_999)
  accounts.setSyncInterval('one', background, 4)
  worker.reloadPollingIntervals()
  sync.mockClear()
  await tick(1)
  expect(sync).toHaveBeenCalledExactlyOnceWith(new Set(['one']))

  worker.setFocusState(false)
  sync.mockClear()
  await tick(239_999)
  expect(sync).not.toHaveBeenCalled()
  await tick(1)
  expect(sync).toHaveBeenCalledExactlyOnceWith(new Set(['one']))
})
