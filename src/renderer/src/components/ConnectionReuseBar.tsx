import { useEffect, useState } from 'react'
import { Link2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { ConnectionWorkspace, ReusableConnection } from '@shared/ipc-contract'

export default function ConnectionReuseBar({ target, refreshKey, onReuse, compact = false, disabled = false }: {
  target: ConnectionWorkspace
  refreshKey: string
  onReuse: (sourceId: string) => Promise<void>
  compact?: boolean
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const api = window.imokecal?.connections
  const [sources, setSources] = useState<ReusableConnection[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!api) return
    let active = true
    api.listReusable(target).then((candidates) => {
      if (active) setSources(candidates)
    }).catch(() => {
      if (active) setSources([])
    })
    return () => { active = false }
  }, [api, refreshKey, target])

  const selected = sources.find((source) => source.id === selectedId) ?? sources[0]
  if (!selected) return null
  const heading = t(target === 'tasks' ? 'connectionReuse.fromCalendar' : 'connectionReuse.fromTasks')
  const label = ({ name, username, host }: ReusableConnection) => `${name} · ${username}@${host}`

  async function reuse(sourceId: string) {
    setBusy(true)
    setFailed(false)
    try {
      await onReuse(sourceId)
      setSources((current) => current.filter((source) => source.id !== sourceId))
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-label={heading} className={compact ? 'px-1.5 py-2' : 'shrink-0 border-b border-hairline bg-surface px-5 py-2.5'}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Link2 className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
        <span className="text-sm font-medium text-primary">{heading}</span>
        {sources.length === 1 ? <span className="min-w-0 truncate text-xs text-secondary" title={label(selected)}>{label(selected)}</span> : (
          <select aria-label={heading} className="gc-input max-w-full px-2 py-1 text-xs"
            disabled={busy || disabled} value={selected.id} onChange={(event) => { setSelectedId(event.target.value); setFailed(false) }}>
            {sources.map((source) => <option key={source.id} value={source.id}>{label(source)}</option>)}
          </select>
        )}
        <button type="button" className="gc-btn ml-auto" disabled={busy || disabled} onClick={() => void reuse(selected.id)}>
          {t(busy ? 'connectionReuse.connecting' : target === 'tasks' ? 'connectionReuse.addToTasks' : 'connectionReuse.addToCalendar')}
        </button>
      </div>
      {failed && <p role="alert" className="mt-2 text-xs text-today">{t('connectionReuse.failed')}</p>}
    </section>
  )
}
