import { copyFileSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { APP_SLUG, DATABASE_FILE_NAME, LEGACY_DATABASE_FILE_NAME, LEGACY_SLUG } from '@shared/app-identity'
import { createSqliteDriver } from './db/sqlite-driver'
import { backupDatabaseTo } from './db/backup'

/** Keep an existing installed profile together with its session and backups. */
export function packagedProfileDirectory(appData: string): string {
  const preferred = join(appData, APP_SLUG)
  const previous = join(appData, LEGACY_SLUG)
  const hasDatabase = (folder: string) =>
    [DATABASE_FILE_NAME, LEGACY_DATABASE_FILE_NAME].some((file) => existsSync(join(folder, file)))
  return hasDatabase(preferred) || !hasDatabase(previous) ? preferred : previous
}

export function adoptLegacyUserData(profile: string, portable = false): boolean {
  const dest = join(profile, DATABASE_FILE_NAME)
  if (existsSync(dest)) return false

  const parent = dirname(profile)
  const candidates = [
    { db: join(profile, LEGACY_DATABASE_FILE_NAME) },
    ...(portable ? [
      { db: join(profile, 'data', DATABASE_FILE_NAME), env: join(profile, 'data', APP_SLUG + '.env') },
      { db: join(profile, 'data', LEGACY_DATABASE_FILE_NAME), env: join(profile, 'data', LEGACY_SLUG + '.env') }
    ] : ['gone-calendar', 'Gone Calendar'].map((dir) => ({
      db: join(parent, dir, 'gone-calendar.sqlite'),
      env: join(parent, dir, 'gone-calendar.env')
    })))
  ]
  const previous = candidates.find(({ db }) => existsSync(db))
  if (!previous) return false

  mkdirSync(profile, { recursive: true })
  const staging = join(profile, '.migrating-' + randomUUID() + '.sqlite')
  const currentEnv = join(profile, APP_SLUG + '.env')
  const oldEnv = join(profile, LEGACY_SLUG + '.env')
  const database = createSqliteDriver(previous.db)
  try {
    if (previous.env && !existsSync(currentEnv) && !existsSync(oldEnv) && existsSync(previous.env)) {
      copyFileSync(previous.env, currentEnv)
    }
    // A snapshot includes committed WAL contents and leaves the original intact.
    backupDatabaseTo(database, staging)
    renameSync(staging, dest)
    return true
  } finally {
    try {
      database.close()
    } finally {
      rmSync(staging, { force: true })
    }
  }
}
