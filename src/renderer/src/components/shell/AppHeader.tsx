import React from 'react'
import { useTranslation } from 'react-i18next'
import type { DateTime } from 'luxon'
import { ChevronLeft, ChevronRight, Plus, Settings } from 'lucide-react'
import type { CalendarViewType } from '@shared/visible-range'
import type { Calendar, CalendarAccount } from '@shared/event-model'
import { SyncButtons } from './SyncButtons'
import { MonthYearPicker } from '../MonthYearPicker'
import ViewSwitcher from './ViewSwitcher'

interface AppHeaderProps {
  onOpenMenu: () => void
  title: string
  currentView: CalendarViewType
  anchorDate: DateTime
  onSelectDate: (date: DateTime) => void
  onPrev: () => void
  onNext: () => void
  calendars: Calendar[]
  accounts: CalendarAccount[]
  taskServers: Pick<CalendarAccount, 'id' | 'name'>[]
  syncing: boolean
  onSync: (sourceId?: string) => void
  onNewEvent: () => void
  onChangeView: (view: CalendarViewType) => void
  search: React.ReactNode
  conflictCount?: number
}

/**
 * Period navigation on the left, calendar actions on the right. T goes to
 * today, as does Week view's week number.
 */
export const AppHeader: React.FC<AppHeaderProps> = ({
  onOpenMenu,
  title,
  currentView,
  anchorDate,
  onSelectDate,
  onPrev,
  onNext,
  calendars,
  accounts,
  taskServers,
  syncing,
  onSync,
  onNewEvent,
  onChangeView,
  search,
  conflictCount
}) => {
  const { t } = useTranslation()

  return (
    <header className="relative z-20 flex h-12 shrink-0 items-center justify-between gap-2 border-b border-hairline bg-surface px-3 select-none">
      <div className="flex min-w-0 items-center gap-2">
        <div className="flex shrink-0 items-center">
          <button type="button" className="gc-icon-btn" onClick={onPrev} title={t('nav.prev')} aria-label={t('nav.prev')}>
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button type="button" className="gc-icon-btn" onClick={onNext} title={t('nav.next')} aria-label={t('nav.next')}>
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>
        {title && (
          <h1 className="truncate py-0.5 text-[28px] font-normal leading-snug tracking-tight text-primary">
            {currentView === 'month' ? <MonthYearPicker date={anchorDate} onChange={onSelectDate} /> : title}
          </h1>
        )}
      </div>

      <div className="mx-auto flex min-w-0 max-w-lg flex-1 px-1 sm:px-3">{search}</div>

      <div className="flex shrink-0 items-center gap-1">
        <SyncButtons calendars={calendars} accounts={accounts} syncing={syncing} onSync={onSync} taskServers={taskServers} />
        <button
          type="button"
          className="gc-btn-primary mr-1"
          onClick={onNewEvent}
          title={`${t('actions.newEvent')} (N)`}
        >
          <Plus className="h-4 w-4" />
          <span>{t('actions.newEvent')}</span>
        </button>
        <ViewSwitcher currentView={currentView} onChange={onChangeView} />
        <button
          type="button"
          onClick={onOpenMenu}
          className="gc-icon-btn relative"
          title={`${t('settings.title')} (,)`}
          aria-label={t('settings.title')}
        >
          <Settings className="h-4 w-4" />
          {conflictCount ? (
            <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-today" />
          ) : null}
        </button>
      </div>
    </header>
  )
}

export default AppHeader
