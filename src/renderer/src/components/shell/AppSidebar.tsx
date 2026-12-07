import React, { useState } from 'react'
import { DateTime } from 'luxon'
import type { Calendar, CalendarAccount, ExpandedOccurrence } from '@shared/event-model'
import MiniCalendar from '../MiniCalendar'
import SidebarCalendars from './SidebarCalendars'

interface AppSidebarProps {
  anchorDate: DateTime
  occurrences: ExpandedOccurrence[]
  firstDayOfWeek: number
  onSelectDate: (date: DateTime) => void
  onPrevMonth: () => void
  onNextMonth: () => void
  accounts: CalendarAccount[]
  calendars: Calendar[]
  onToggleCalendarVisibility: (cal: Calendar) => void
  onSetCalendarsVisibility: (changes: { id: string; isVisible: boolean }[]) => void
  onChangeCalendarColor: (cal: Calendar, hex: string) => void
  onOpenAccount: (accountId: string | null) => void
  onAddCalendar: (accountId?: string) => void
  onDeleteCalendar: (calendar: Calendar, synology: boolean) => void
  onRenameCalendar: (calendar: Calendar, synology: boolean) => void
  afterCalendars?: (collapsed: boolean, onToggle: () => void) => React.ReactNode
}

export const AppSidebar: React.FC<AppSidebarProps> = ({
  anchorDate,
  occurrences,
  firstDayOfWeek,
  onSelectDate,
  onPrevMonth,
  onNextMonth,
  accounts,
  calendars,
  onToggleCalendarVisibility,
  onSetCalendarsVisibility,
  onChangeCalendarColor,
  onOpenAccount,
  onAddCalendar,
  onDeleteCalendar,
  onRenameCalendar,
  afterCalendars
}) => {
  const [collapsed, setCollapsed] = useState<'calendar' | 'tasks' | null>(null)
  const toggle = (section: 'calendar' | 'tasks'): void => {
    setCollapsed((current) => current === section ? null : section)
  }

  return (
    <aside className="flex w-64 shrink-0 flex-col gap-4 overflow-y-auto border-r border-hairline bg-sidebar p-3.5 select-none [&>*]:shrink-0">
      <MiniCalendar
        anchorDate={anchorDate}
        occurrences={occurrences}
        firstDayOfWeek={firstDayOfWeek}
        onSelectDate={onSelectDate}
        onPrevMonth={onPrevMonth}
        onNextMonth={onNextMonth}
      />
      <SidebarCalendars
        sectionCollapsed={collapsed === 'calendar'}
        onToggleSection={() => toggle('calendar')}
        accounts={accounts}
        calendars={calendars}
        onToggleVisibility={onToggleCalendarVisibility}
        onSetVisibility={onSetCalendarsVisibility}
        onChangeColor={onChangeCalendarColor}
        onOpenAccount={onOpenAccount}
        onAddCalendar={onAddCalendar}
        onDeleteCalendar={onDeleteCalendar}
        onRenameCalendar={onRenameCalendar}
      />
      {afterCalendars?.(collapsed === 'tasks', () => toggle('tasks'))}
    </aside>
  )
}

export default AppSidebar
