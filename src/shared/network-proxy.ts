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

export function isManualProxyMode(mode: unknown): mode is ManualProxy['mode'] {
  return mode === 'http' || mode === 'socks5'
}

export interface NetworkProxyState {
  config: NetworkProxyConfig
  useAuthentication: boolean
  username: string
  hasPassword: boolean
  unavailable: boolean
}

export interface NetworkProxyInput {
  config: NetworkProxyConfig
  /** Omitting login removes authentication. An empty password keeps the current one on the same proxy. */
  login?: { username: string; password: string }
}

export type NetworkProxyProblem = 'invalidMode' | 'invalidHost' | 'invalidPort' | 'invalidPac'
  | 'invalidLogin' | 'keyring' | 'applyFailed'

export type NetworkProxySaveResult =
  | { success: true; state: NetworkProxyState }
  | { success: false; problem: NetworkProxyProblem }
