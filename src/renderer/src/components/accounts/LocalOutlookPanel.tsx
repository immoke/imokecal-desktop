import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LocalOutlookCalendar } from '@shared/ipc-contract'

interface Props {
  refresh: () => Promise<void>
  back: () => void
}

export const LocalOutlookPanel: React.FC<Props> = ({ refresh, back }) => {
  const { t } = useTranslation()
  const [calendars, setCalendars] = useState<LocalOutlookCalendar[] | null>(null)
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const run = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (err) {
      setError(String(err).replace(/^.*?Error invoking remote method .*?: (?:Error: )?/, '').replace(/^Error: /, ''))
    } finally {
      setBusy(false)
    }
  }

  const api = window.imokecal?.subscriptions
  return (
    <>
      <section className="flex flex-col gap-2 rounded border border-hairline p-3" aria-label={t('outlook.title')}>
        <h3 className="text-sm font-medium text-primary">{t('outlook.title')}</h3>
        <p className="text-xs text-muted">{t('outlook.hint')}</p>
        {!!error && <p className="text-xs text-red-500" role="alert">{error}</p>}
        {calendars?.length === 0 && <p className="text-xs text-muted">{t('outlook.empty')}</p>}
        {!!calendars?.length && (
          <select className="gc-input w-full" aria-label={t('outlook.title')} value={selected} disabled={busy}
            onChange={(event) => setSelected(event.target.value)}>
            {calendars.map((calendar) => (
              <option key={calendar.id} value={calendar.id}>{calendar.email || calendar.name}</option>
            ))}
          </select>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="gc-btn" disabled={busy || !api}
            onClick={() => void run(async () => {
              const found = await api!.listOutlook()
              setCalendars(found)
              setSelected(found[0]?.id ?? '')
            })}>
            {t('outlook.list')}
          </button>
          {!!selected && (
            <button type="button" className="gc-btn-primary" disabled={busy || !api}
              onClick={() => void run(async () => {
                await api!.addOutlook(selected)
                await refresh()
                back()
              })}>
              {t('outlook.add')}
            </button>
          )}
        </div>
      </section>
      <div className="space-y-1">
        <h3 className="text-sm font-medium text-primary">{t('outlook.browser')}</h3>
        <p className="text-xs text-muted">{t('outlook.browserHint')}</p>
      </div>
    </>
  )
}
