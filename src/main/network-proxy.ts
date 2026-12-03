import { isIP } from 'node:net'
import { session } from 'electron'
import { Agent, ProxyAgent, Socks5ProxyAgent, type Dispatcher } from 'undici'
import {
  DEFAULT_NETWORK_PROXY, DEFAULT_NETWORK_TEST_URL, isManualProxyMode, type ManualProxy, type NetworkProxyConfig,
  type NetworkProxyProblem, type NetworkProxySaveResult, type NetworkProxyState, type NetworkProxyTestResult
} from '@shared/network-proxy'
import type { ISqliteDatabase } from './db/sqlite-driver'
import { releaseVersion } from './release-version'
import { EncryptionUnavailableError, SecureStore } from './secure-store'
import type { HttpTransport } from './sync/http'

const CONFIG_KEY = 'network-proxy:config'
const FORBIDDEN_HOST = /[\s/\\@?#%]/
const CONTROL_CHARACTER = /\p{Cc}/u
const PROBE_TIMEOUT_MS = 10_000

interface ProxyLogin {
  username: string
  password: string
}

interface StoredProxy {
  config: NetworkProxyConfig
  useAuthentication: boolean
  testUrl: string | null
}

interface Route {
  fetch: HttpTransport
  dispatcher?: Dispatcher
  pacSlot?: number
  closeConnections?: () => Promise<void>
}

class ProxyConfigurationError extends Error {
  constructor(readonly problem: NetworkProxyProblem) {
    super(problem)
  }
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
}

export function proxyConfig(value: unknown): NetworkProxyConfig {
  const input = recordOf(value)
  const { mode } = input
  if (mode === 'direct' || mode === 'system') return { mode }
  if (mode === 'pac') {
    const url = typeof input.pacUrl === 'string' && input.pacUrl.length <= 2048
      ? URL.parse(input.pacUrl.trim()) : null
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) {
      throw new ProxyConfigurationError('invalidPac')
    }
    return { mode, pacUrl: url.href }
  }
  if (!isManualProxyMode(mode)) throw new ProxyConfigurationError('invalidMode')
  const candidate = typeof input.host === 'string' ? input.host.trim() : ''
  const bare = candidate.replace(/^\[(.+)\]$/, '$1')
  const host = isIP(bare) === 6 ? URL.parse(`http://[${bare}]`)?.hostname
    : /^[\p{L}\d]/u.test(candidate) && !FORBIDDEN_HOST.test(candidate) && !candidate.includes(':')
      ? URL.parse(`http://${candidate}`)?.hostname : undefined
  if (!host || host.length > 255 || (!host.startsWith('[') && !/^[a-z0-9_][a-z0-9_.-]*$/i.test(host))) {
    throw new ProxyConfigurationError('invalidHost')
  }
  const { port } = input
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new ProxyConfigurationError('invalidPort')
  }
  return { mode, host, port }
}

function identicalManualProxy(config: NetworkProxyConfig, next: ManualProxy): boolean {
  return 'host' in config && config.mode === next.mode && config.host === next.host && config.port === next.port
}

function testAddress(value: unknown): string | null {
  if (value === null) return null
  const url = typeof value === 'string' && value.length <= 2048 ? URL.parse(value.trim()) : null
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new ProxyConfigurationError('invalidTestUrl')
  }
  return url.href
}

function proxyLogin(value: unknown, config: ManualProxy, prior: ProxyLogin | null): ProxyLogin {
  const input = recordOf(value)
  const username = typeof input.username === 'string' ? input.username.trim() : ''
  const password = typeof input.password === 'string' && input.password
    ? input.password : prior?.username === username ? prior.password : ''
  const limit = config.mode === 'socks5' ? 255 : 4096
  if (!username || !password || (config.mode === 'http' && username.includes(':')) ||
    CONTROL_CHARACTER.test(username) || CONTROL_CHARACTER.test(password) ||
    Buffer.byteLength(username) > limit || Buffer.byteLength(password) > limit) {
    throw new ProxyConfigurationError('invalidLogin')
  }
  return { username, password }
}

function nodeRoute(dispatcher: Dispatcher): Route {
  return {
    dispatcher,
    fetch: (url, init) => {
      const options: RequestInit & { dispatcher: Dispatcher } = { ...init, dispatcher }
      return fetch(url, options)
    }
  }
}

/**
 * Main-process network settings, separate from the renderer's ordinary settings.
 * Saving prepares the new route first, commits settings and credentials together,
 * and then switches new requests. An unreadable saved login never sends traffic directly.
 */
export class NetworkProxy {
  private readonly credentials: SecureStore
  private stored: StoredProxy = { config: DEFAULT_NETWORK_PROXY, useAuthentication: false, testUrl: null }
  private route?: Route
  private unavailable = false
  private testing = false
  private pending: Promise<unknown> = Promise.resolve()

  constructor(private readonly db: ISqliteDatabase) {
    this.credentials = new SecureStore(db)
  }

  async start(): Promise<boolean> {
    try {
      const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get<{ value: string }>(CONFIG_KEY)
      if (row) {
        const value = recordOf(JSON.parse(row.value))
        this.stored = {
          config: proxyConfig(value.config), useAuthentication: value.useAuthentication === true,
          testUrl: testAddress(value.testUrl ?? null)
        }
      }
      const login = this.stored.useAuthentication ? this.credentials.getProxyLogin() : null
      if (this.stored.useAuthentication && !login) throw new EncryptionUnavailableError()
      this.route = await this.prepareRoute(this.stored.config, login)
      return true
    } catch {
      this.unavailable = true
      return false
    }
  }

  readonly fetch: HttpTransport = (url, init) => {
    if (!this.route) return Promise.reject(new Error('Network proxy settings are unavailable'))
    return this.route.fetch(url, init)
  }

  getState(): NetworkProxyState {
    const login = this.stored.useAuthentication ? this.credentials.getProxyLogin() : null
    return {
      ...this.stored, username: login?.username ?? '', hasPassword: Boolean(login?.password),
      unavailable: this.unavailable
    }
  }

  save(value: unknown): Promise<NetworkProxySaveResult> {
    const save = this.pending.then(() => this.apply(value))
    this.pending = save.catch(() => {})
    return save
  }

  async test(value: unknown): Promise<NetworkProxyTestResult> {
    if (this.testing) return { success: false, problem: 'testBusy' }
    this.testing = true
    const signal = AbortSignal.timeout(PROBE_TIMEOUT_MS)
    let route: Route | undefined
    try {
      const { config, login, testUrl } = this.readInput(value)
      route = await this.prepareRoute(config, login, true)
      const start = performance.now()
      const response = await route.fetch(testUrl ?? DEFAULT_NETWORK_TEST_URL, {
        method: 'GET', redirect: 'manual', credentials: 'omit', cache: 'no-store', signal,
        headers: { 'User-Agent': `Mozilla/5.0 (iMoke-Calendar/${releaseVersion()})` }
      })
      const elapsedMs = Math.round(performance.now() - start)
      await response.body?.cancel().catch(() => {})
      return { success: testUrl === null ? response.status === 204 : response.ok, status: response.status, elapsedMs }
    } catch (error) {
      return { success: false, problem: error instanceof ProxyConfigurationError ? error.problem
        : signal.aborted ? 'testTimeout' : 'testFailed' }
    } finally {
      await route?.dispatcher?.destroy().catch(() => {})
      await route?.closeConnections?.().catch(() => {})
      this.testing = false
    }
  }

  private readInput(value: unknown): { config: NetworkProxyConfig; login: ProxyLogin | null; testUrl: string | null } {
    const { config: request, login: requestedLogin, testUrl } = recordOf(value)
    const config = proxyConfig(request)
    let login: ProxyLogin | null = null
    if (requestedLogin !== undefined) {
      if (!('host' in config)) throw new ProxyConfigurationError('invalidLogin')
      const oldLogin = identicalManualProxy(this.stored.config, config) && this.stored.useAuthentication
        ? this.credentials.getProxyLogin() : null
      login = proxyLogin(requestedLogin, config, oldLogin)
    }
    return { config, login, testUrl: testUrl === undefined ? this.stored.testUrl : testAddress(testUrl) }
  }

  private async apply(value: unknown): Promise<NetworkProxySaveResult> {
    let route: Route | undefined
    try {
      const { config, login, testUrl } = this.readInput(value)
      const stored = { config, testUrl, useAuthentication: login !== null }
      route = await this.prepareRoute(config, login)
      this.db.transaction(() => {
        if (login) this.credentials.storeProxyLogin(login)
        else this.credentials.deleteProxyLogin()
        this.db.prepare(`
          INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
        `).run(CONFIG_KEY, JSON.stringify(stored), new Date().toISOString())
      })()
      const previous = this.route
      this.route = route
      this.stored = stored
      this.unavailable = false
      void previous?.dispatcher?.close().catch(() => {})
      return { success: true, state: this.getState() }
    } catch (error) {
      void route?.dispatcher?.destroy().catch(() => {})
      const problem = error instanceof ProxyConfigurationError ? error.problem
        : error instanceof EncryptionUnavailableError ? 'keyring' : 'applyFailed'
      return { success: false, problem }
    }
  }

  private async prepareRoute(config: NetworkProxyConfig, login: ProxyLogin | null, testing = false): Promise<Route> {
    if (config.mode === 'direct') return nodeRoute(new Agent())
    if (config.mode === 'system' || config.mode === 'pac') {
      // Keep this session away from the UI and its cookies. Stage PAC changes in
      // the other slot so a failed save cannot change the current route.
      const slot = this.route?.pacSlot === 0 ? 1 : 0
      const partition = testing ? 'imokecal-network-probe'
        : config.mode === 'system' ? 'imokecal-network-system' : `imokecal-network-pac-${slot}`
      const network = session.fromPartition(partition, { cache: false })
      if (testing || config.mode === 'pac') await network.closeAllConnections()
      await network.setProxy(config.mode === 'system' ? { mode: 'system' } : { mode: 'pac_script', pacScript: config.pacUrl })
      return {
        pacSlot: config.mode === 'pac' ? slot : undefined,
        closeConnections: testing ? () => network.closeAllConnections() : undefined,
        fetch: (url, init) => network.fetch(url, { ...init, bypassCustomProtocolHandlers: true })
      }
    }
    const endpoint = `${config.mode}://${config.host}:${config.port}`
    if (config.mode === 'socks5') return nodeRoute(new Socks5ProxyAgent(endpoint, login ?? {}))
    const token = login ? `Basic ${Buffer.from(`${login.username}:${login.password}`).toString('base64')}` : undefined
    // Proxy-Authorization lives on the dispatcher, never on the origin request.
    return nodeRoute(new ProxyAgent({ uri: endpoint, token, proxyTunnel: false }))
  }
}
