import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DEFAULT_NETWORK_TEST_URL, PROXY_MODES, isManualProxyMode, type NetworkProxyConfig, type NetworkProxyInput,
  type NetworkProxyProblem, type NetworkProxyState, type NetworkProxyTestResult, type ProxyMode
} from '@shared/network-proxy'
import { CustomSelect, TextInput } from './ui'

export default function NetworkSettings() {
  const { t } = useTranslation()
  const api = window.imokecal?.network
  const [initial, setInitial] = useState<NetworkProxyState>()
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    void api?.getProxy().then((state) => {
      if (active) setInitial(state)
    }).catch(() => {
      if (active) setFailed(true)
    })
    return () => { active = false }
  }, [api])

  if (failed || !api) return <p role="alert" className="py-3 text-sm text-today">{t('network.loadFailed')}</p>
  if (!initial) return <p role="status" className="py-3 text-sm text-muted">{t('network.loading')}</p>
  return <ProxyForm initial={initial} api={api} />
}

function ProxyForm({ initial, api }: {
  initial: NetworkProxyState
  api: NonNullable<Window['imokecal']>['network']
}) {
  const { t } = useTranslation()
  const [saved, setSaved] = useState(initial)
  const [mode, setMode] = useState<ProxyMode>(initial.config.mode)
  const [host, setHost] = useState('host' in initial.config ? initial.config.host : '')
  const [port, setPort] = useState('port' in initial.config ? String(initial.config.port) : '')
  const [pacUrl, setPacUrl] = useState('pacUrl' in initial.config ? initial.config.pacUrl : '')
  const [authenticate, setAuthenticate] = useState(initial.useAuthentication)
  const [username, setUsername] = useState(initial.username)
  const [password, setPassword] = useState('')
  const [customTest, setCustomTest] = useState(initial.testUrl !== null)
  const [testUrl, setTestUrl] = useState(initial.testUrl ?? '')
  const [result, setResult] = useState<NetworkProxyTestResult>()
  const [operation, setOperation] = useState<'save' | 'test' | null>(null)
  const busy = operation !== null
  const [applied, setApplied] = useState(false)
  const [problem, setProblem] = useState<NetworkProxyProblem>()
  const manual = isManualProxyMode(mode)
  const retainsPassword = saved.hasPassword && 'host' in saved.config &&
    saved.config.mode === mode && saved.config.host === host.trim() &&
    saved.config.port === Number(port) && saved.username === username.trim()

  const edit = <T,>(setter: (value: T) => void) => (value: T) => {
    setter(value)
    setProblem(undefined)
    setApplied(false)
    setResult(undefined)
  }

  function currentInput(): NetworkProxyInput {
    const config: NetworkProxyConfig = mode === 'pac' ? { mode, pacUrl }
      : isManualProxyMode(mode) ? { mode, host, port: /^\d+$/.test(port.trim()) ? Number(port) : NaN }
        : { mode }
    return {
      config, login: manual && authenticate ? { username, password } : undefined,
      testUrl: customTest ? testUrl : null
    }
  }

  function begin(operation: 'save' | 'test'): void {
    setOperation(operation)
    setProblem(undefined)
    setApplied(false)
    setResult(undefined)
  }

  async function runTest(): Promise<void> {
    if (busy) return
    begin('test')
    try {
      setResult(await api.testProxy(currentInput()))
    } catch {
      setResult({ success: false, problem: 'testFailed' })
    } finally {
      setOperation(null)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (busy) return
    begin('save')
    try {
      const result = await api.saveProxy(currentInput())
      if (!result.success) {
        setProblem(result.problem)
        return
      }
      const state = result.state
      setSaved(state)
      setAuthenticate(state.useAuthentication)
      setUsername(state.username)
      setPassword('')
      if (state.testUrl !== null) setTestUrl(state.testUrl)
      if ('host' in state.config) {
        setHost(state.config.host)
        setPort(String(state.config.port))
      } else if ('pacUrl' in state.config) {
        setPacUrl(state.config.pacUrl)
      }
      setApplied(true)
    } catch {
      setProblem('applyFailed')
    } finally {
      setOperation(null)
    }
  }

  return (
    <form className="flex flex-col gap-3 py-3" onSubmit={(event) => void submit(event)} noValidate>
      <p className="text-xs text-muted">{t('network.scope')}</p>
      <CustomSelect label={t('network.mode')} variant="boxed" value={mode} disabled={busy}
        options={PROXY_MODES.map((value) => ({ value, label: t(`network.modes.${value}`) }))}
        onChange={(value) => edit(setMode)(value as ProxyMode)} />
      {mode === 'system' && <p className="text-xs text-muted">{t('network.systemHint')}</p>}
      {mode === 'pac' && (
        <TextInput label={t('network.pacUrl')} value={pacUrl} onChange={edit(setPacUrl)} type="url"
          placeholder="https://proxy.example.com/proxy.pac" maxLength={2048} variant="boxed" disabled={busy} />
      )}
      {manual && (
        <>
          <div className="grid grid-cols-[minmax(0,1fr)_88px] gap-2">
            <TextInput label={t('network.host')} value={host} onChange={edit(setHost)}
              placeholder="127.0.0.1" maxLength={255} variant="boxed" disabled={busy} />
            <TextInput label={t('network.port')} value={port} onChange={edit(setPort)}
              placeholder={mode === 'http' ? '8080' : '1080'} maxLength={5} variant="boxed" disabled={busy} />
          </div>
          <label className="flex items-center gap-2 text-sm text-primary">
            <input type="checkbox" checked={authenticate} disabled={busy}
              onChange={(event) => edit(setAuthenticate)(event.target.checked)} />
            {t('network.authenticate')}
          </label>
          {authenticate && (
            <>
              <TextInput label={t('network.username')} value={username} onChange={edit(setUsername)}
                variant="boxed" disabled={busy} />
              <TextInput label={t('network.password')} value={password} onChange={edit(setPassword)}
                type="password" placeholder={retainsPassword ? t('network.keepPassword') : undefined}
                variant="boxed" disabled={busy} />
            </>
          )}
        </>
      )}
      <label className="flex items-center gap-2 text-sm text-primary">
        <input type="checkbox" checked={customTest} disabled={busy}
          onChange={(event) => edit(setCustomTest)(event.target.checked)} />
        {t('network.customTest')}
      </label>
      {customTest && <TextInput label={t('network.testUrl')} value={testUrl} onChange={edit(setTestUrl)}
        type="url" maxLength={2048} variant="boxed" disabled={busy} />}
      {!customTest && <p className="break-all text-xs text-muted">{t('network.defaultTest', { url: DEFAULT_NETWORK_TEST_URL })}</p>}
      {saved.unavailable && <p role="alert" className="text-xs text-today">{t('network.unavailable')}</p>}
      {problem && <p role="alert" className="text-xs text-today">{t(`network.problems.${problem}`)}</p>}
      {result && <p role={result.success ? 'status' : 'alert'} className={result.success ? 'text-xs text-primary' : 'text-xs text-today'}>
        {'status' in result
          ? t(result.success ? 'network.testSuccess' : 'network.testStatusError', { status: result.status, ms: result.elapsedMs })
          : t(`network.problems.${result.problem}`)}
      </p>}
      <div className="flex items-center justify-end gap-2">
        {applied && <span role="status" className="text-xs text-muted">{t('network.applied')}</span>}
        <button type="button" className="gc-btn" disabled={busy} onClick={() => void runTest()}>
          {t(operation === 'test' ? 'network.testing' : 'network.test')}
        </button>
        <button type="submit" className="gc-btn-primary" disabled={busy}>
          {t(operation === 'save' ? 'network.saving' : 'network.save')}
        </button>
      </div>
    </form>
  )
}
