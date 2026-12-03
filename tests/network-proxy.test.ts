import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSqliteDriver, type ISqliteDatabase } from '../src/main/db/sqlite-driver'
import { runMigrations } from '../src/main/db/database'
import { SecureStore } from '../src/main/secure-store'
import { NetworkProxy, proxyConfig } from '../src/main/network-proxy'
import { releaseVersion } from '../src/main/release-version'
import { DEFAULT_NETWORK_TEST_URL } from '../src/shared/network-proxy'

const setProxy = vi.hoisted(() => vi.fn(async (_config: unknown) => {}))
const nativeFetch = vi.hoisted(() => vi.fn(async () => new Response('native route')))
vi.mock('electron', async () => {
  const stub = await vi.importActual<Record<string, unknown>>('./stubs/electron')
  return {
    ...stub,
    session: {
      fromPartition: () => ({ setProxy, fetch: nativeFetch, closeAllConnections: async () => {} })
    }
  }
})

describe('network proxy settings', () => {
  let db: ISqliteDatabase
  let proxy: NetworkProxy
  beforeEach(async () => {
    db = createSqliteDriver(':memory:')
    runMigrations(db)
    proxy = new NetworkProxy(db)
    await proxy.start()
  })
  afterEach(() => {
    db.close()
    vi.restoreAllMocks()
    setProxy.mockClear()
    nativeFetch.mockClear()
  })

  it('validates ports, proxy hosts, and PAC URLs without embedded credentials', () => {
    expect(proxyConfig({ mode: 'socks5', host: '::1', port: 1080 }))
      .toEqual({ mode: 'socks5', host: '[::1]', port: 1080 })
    for (const host of ['user@example.test', 'http://proxy.test', 'proxy.test:80']) {
      expect(() => proxyConfig({ mode: 'http', host, port: 8080 })).toThrow('invalidHost')
    }
    expect(() => proxyConfig({ mode: 'http', host: '127.0.0.1', port: 65536 })).toThrow('invalidPort')
    expect(() => proxyConfig({ mode: 'pac', pacUrl: 'https://u:p@proxy.example/proxy.pac' })).toThrow('invalidPac')
    expect(() => proxyConfig({ mode: 'pac', pacUrl: 'file:///somewhere/proxy.pac' })).toThrow('invalidPac')
  })

  it('routes PAC and system requests through the configured Chromium sessions', async () => {
    expect(await proxy.save({ config: { mode: 'system' } })).toMatchObject({ success: true })
    expect(setProxy).toHaveBeenLastCalledWith({ mode: 'system' })
    expect(await (await proxy.fetch('https://calendar.example.test', {})).text()).toBe('native route')
    expect(await proxy.save({ config: { mode: 'pac', pacUrl: 'https://proxy.example/proxy.pac' } })).toMatchObject({ success: true })
    expect(setProxy).toHaveBeenLastCalledWith({ mode: 'pac_script', pacScript: 'https://proxy.example/proxy.pac' })
    expect(await (await proxy.fetch('https://calendar.example.test', {})).text()).toBe('native route')
  })

  it('expects HTTP 204 from the default test address and does not follow redirects', async () => {
    const request = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
    const config = { mode: 'direct' }
    expect(await proxy.test({ config })).toMatchObject({ success: true, status: 204, elapsedMs: expect.any(Number) })
    expect(request).toHaveBeenCalledWith(DEFAULT_NETWORK_TEST_URL, expect.objectContaining({
      method: 'GET', redirect: 'manual', credentials: 'omit', signal: expect.any(AbortSignal),
      headers: { 'User-Agent': `Mozilla/5.0 (iMoke-Calendar/${releaseVersion()})` }
    }))
    expect(await proxy.test({ config })).toMatchObject({ success: false, status: 200 })
    expect(await proxy.test({ config, testUrl: 'http://user:pass@proxy.example/check' }))
      .toEqual({ success: false, problem: 'invalidTestUrl' })
    expect(request).toHaveBeenCalledTimes(2)
    expect(proxy.getState().testUrl).toBeNull()
  })

  it('encrypts credentials and never reuses an old password for a different endpoint', async () => {
    vi.spyOn(SecureStore.prototype, 'encrypt').mockImplementation((text) => Buffer.from(text).toString('base64'))
    vi.spyOn(SecureStore.prototype, 'decrypt').mockImplementation((blob) => Buffer.from(blob, 'base64').toString())
    const config = { mode: 'http', host: '127.0.0.1', port: 8080 }
    const login = { username: 'fixture-user', password: 'fixture-pass' }
    const saved = await proxy.save({ config, login })
    expect(saved).toMatchObject({ success: true, state: { username: 'fixture-user', hasPassword: true } })
    expect(JSON.stringify(saved)).not.toContain('fixture-pass')
    const stored = db.prepare("SELECT value FROM settings WHERE key LIKE 'network-proxy:%'").all<{ value: string }>()
    expect(stored).toHaveLength(2)
    expect(JSON.stringify(stored)).not.toContain('fixture-user')
    expect(JSON.stringify(stored)).not.toContain('fixture-pass')
    expect(await proxy.save({ config, login: { ...login, password: '' } })).toMatchObject({ success: true })
    expect(await proxy.save({ config: { ...config, port: 8081 }, login: { ...login, password: '' } }))
      .toEqual({ success: false, problem: 'invalidLogin' })
    expect(proxy.getState().config).toEqual(config)
    expect(await proxy.save({ config })).toMatchObject({ success: true, state: { hasPassword: false } })
    expect(db.prepare("SELECT value FROM settings WHERE key = 'network-proxy:login'").get()).toBeUndefined()
  })

  it('keeps the old route if encryption fails and refuses to bypass unreadable credentials on restart', async () => {
    const config = { mode: 'http', host: '127.0.0.1', port: 8080 }
    const login = { username: 'fixture-user', password: 'fixture-pass' }
    expect(await proxy.save({ config, login })).toEqual({ success: false, problem: 'keyring' })
    expect(proxy.getState().config.mode).toBe('direct')
    db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)')
      .run('network-proxy:config', JSON.stringify({ config, useAuthentication: true }), new Date().toISOString())
    const restored = new NetworkProxy(db)
    expect(await restored.start()).toBe(false)
    expect(restored.getState()).toMatchObject({ config, unavailable: true })
    await expect(restored.fetch('http://calendar.example.test', {})).rejects.toThrow('proxy settings')
  })
})
