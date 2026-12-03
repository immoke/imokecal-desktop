import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LEGACY_DATABASE_FILE_NAME, LEGACY_SLUG } from '../src/shared/app-identity'
import { adoptLegacyUserData, packagedProfileDirectory } from '../src/main/adopt-legacy-userdata'
import { createSqliteDriver } from '../src/main/db/sqlite-driver'

/**
 * Renaming the app moves Electron's userData directory. Without this adoption
 * step the new name starts on an empty database and every existing event looks
 * deleted.
 */
describe('adoptLegacyUserData', () => {
  let root: string
  let legacyDir: string
  let newDir: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'imokecal-adopt-'))
    legacyDir = join(root, 'gone-calendar')
    newDir = join(root, 'imokecal')
    mkdirSync(legacyDir, { recursive: true })
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  /** A legacy profile holding one event, left open so its writes sit in the WAL. */
  function seedLegacy(): ReturnType<typeof createSqliteDriver> {
    const db = createSqliteDriver(join(legacyDir, 'gone-calendar.sqlite'))
    db.exec('CREATE TABLE events (id TEXT PRIMARY KEY, title TEXT NOT NULL)')
    db.prepare('INSERT INTO events (id, title) VALUES (?, ?)').run('ev-1', 'Family remembrance')
    writeFileSync(join(legacyDir, 'gone-calendar.env'), 'GOOGLE_OAUTH_CLIENT_ID=abc')
    return db
  }

  function titlesIn(dbPath: string): string[] {
    const db = createSqliteDriver(dbPath)
    try {
      return db.prepare('SELECT title FROM events').all<{ title: string }>().map((r) => r.title)
    } finally {
      db.close()
    }
  }

  it('brings the events across, including writes still sitting in the WAL', () => {
    const legacy = seedLegacy()
    try {
      expect(adoptLegacyUserData(newDir)).toBe(true)
      expect(titlesIn(join(newDir, 'imokecal.sqlite'))).toEqual(['Family remembrance'])
    } finally {
      legacy.close()
    }
  })

  it('carries the credentials file over too', () => {
    const legacy = seedLegacy()
    try {
      adoptLegacyUserData(newDir)
      expect(readFileSync(join(newDir, 'imokecal.env'), 'utf8')).toBe('GOOGLE_OAUTH_CLIENT_ID=abc')
    } finally {
      legacy.close()
    }
  })

  it('leaves the old profile in place so the previous build still works', () => {
    const legacy = seedLegacy()
    try {
      adoptLegacyUserData(newDir)
      expect(titlesIn(join(legacyDir, 'gone-calendar.sqlite'))).toEqual(['Family remembrance'])
    } finally {
      legacy.close()
    }
  })

  it('never overwrites a database that already exists under the new name', () => {
    const legacy = seedLegacy()
    try {
      mkdirSync(newDir, { recursive: true })
      const current = createSqliteDriver(join(newDir, 'imokecal.sqlite'))
      current.exec('CREATE TABLE events (id TEXT PRIMARY KEY, title TEXT NOT NULL)')
      current.prepare('INSERT INTO events (id, title) VALUES (?, ?)').run('ev-2', 'Sprint planning')
      current.close()

      expect(adoptLegacyUserData(newDir)).toBe(false)
      expect(titlesIn(join(newDir, 'imokecal.sqlite'))).toEqual(['Sprint planning'])
    } finally {
      legacy.close()
    }
  })

  it('migrates the previous portable filename without closing the source or losing its WAL', () => {
    mkdirSync(newDir)
    const oldFile = join(newDir, LEGACY_DATABASE_FILE_NAME)
    const previous = createSqliteDriver(oldFile)
    try {
      previous.exec("CREATE TABLE events (title TEXT); INSERT INTO events VALUES ('Portable appointment')")
      expect(adoptLegacyUserData(newDir, true)).toBe(true)
      expect(titlesIn(join(newDir, 'imokecal.sqlite'))).toEqual(['Portable appointment'])
      expect(existsSync(oldFile)).toBe(true)
      expect(adoptLegacyUserData(newDir, true)).toBe(false)
    } finally {
      previous.close()
    }
  })

  it('finds the existing installed profile even after the database has the new filename', () => {
    const previous = join(root, LEGACY_SLUG)
    mkdirSync(previous)
    writeFileSync(join(previous, 'imokecal.sqlite'), '')
    expect(packagedProfileDirectory(root)).toBe(previous)
    mkdirSync(newDir)
    writeFileSync(join(newDir, 'imokecal.sqlite'), '')
    expect(packagedProfileDirectory(root)).toBe(newDir)
  })

  it('does nothing when there is no previous install', () => {
    expect(adoptLegacyUserData(newDir)).toBe(false)
    expect(existsSync(join(newDir, 'imokecal.sqlite'))).toBe(false)
  })
})
