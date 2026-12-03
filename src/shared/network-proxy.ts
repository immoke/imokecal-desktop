export const PROXY_MODES = ['direct', 'system', 'http', 'socks5', 'pac'] as const
export type ProxyMode = typeof PROXY_MODES[number]

export interface ManualProxy {
  mode: 'http' | 'socks5'
  host: string
  port: number
}

export type NetworkProxyConfig =
  | { mode: 'direct' }
  | { mode: 'system' }
  | { mode: 'pac'; pacUrl: string }
  | ManualProxy

export const DEFAULT_NETWORK_PROXY: NetworkProxyConfig = { mode: 'direct' }
export const DEFAULT_NETWORK_TEST_URL = 'https://connect.rom.miui.com/generate_204'

export function isManualProxyMode(mode: unknown): mode is ManualProxy['mode'] {
  return mode === 'http' || mode === 'socks5'
}

export interface NetworkProxyState {
  config: NetworkProxyConfig
  useAuthentication: boolean
  username: string
  hasPassword: boolean
  unavailable: boolean
  testUrl: string | null
}

export interface NetworkProxyInput {
  config: NetworkProxyConfig
  /** Omitting login removes authentication. An empty password keeps the current one on the same proxy. */
  login?: { username: string; password: string }
  /** Null uses the default. Omit to keep the saved test address. */
  testUrl?: string | null
}

export type NetworkProxyProblem = 'invalidMode' | 'invalidHost' | 'invalidPort' | 'invalidPac'
  | 'invalidLogin' | 'invalidTestUrl' | 'keyring' | 'applyFailed'

export type NetworkProxySaveResult =
  | { success: true; state: NetworkProxyState }
  | { success: false; problem: NetworkProxyProblem }

export type NetworkProxyTestResult =
  | { success: boolean; status: number; elapsedMs: number }
  | { success: false; problem: NetworkProxyProblem | 'testBusy' | 'testTimeout' | 'testFailed' }
