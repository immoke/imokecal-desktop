import type { ComponentProps } from 'react'
import type { DateTime } from 'luxon'
import type { CalendarViewType } from '@shared/visible-range'
import MonthView from './MonthView'
import WeekView from './WeekView'
import DayView from './DayView'
import YearView from './YearView'
import ListView from './ListView'

type WeekProps = ComponentProps<typeof WeekView>
type SharedProps = Pick<WeekProps, 'anchorDate' | 'occurrences' | 'showLunar' | 'selectedOccurrenceId' | 'onSelectOccurrence'>
type DragProps = Pick<WeekProps, 'draggedOccurrenceId' | 'dropTarget' | 'onDragStart' | 'onDragEnd' | 'onDragOverTarget' | 'onDropOnDate'>

interface Props extends SharedProps, Pick<WeekProps, 'previewSlot' | 'onSelectSlot' | 'onDeleteOccurrence' |
  'onGoToday' | 'onDropOnAllDayLane' | 'onResizeCommit' | 'onResizeBusyEnd'> {
  view: CalendarViewType
  showWeekNumbers: boolean
  drag: DragProps
  onSelectDate: (date: DateTime) => void
  onAddEvent: () => void
  onPrev: () => void
  onNext: () => void
  onStepMonths: (months: number) => void
  onSelectYearMonth: (year: number, month: number) => void
  onSelectYearDate: (date: DateTime) => void
  onListEdge: (direction: 'past' | 'future') => void
}

export function CalendarViews(props: Props) {
  const shared = {
    anchorDate: props.anchorDate,
    occurrences: props.occurrences,
    showLunar: props.showLunar,
    selectedOccurrenceId: props.selectedOccurrenceId,
    onSelectOccurrence: props.onSelectOccurrence
  }
  const timed = {
    ...shared,
    ...props.drag,
    previewSlot: props.previewSlot,
    onSelectSlot: props.onSelectSlot,
    onResizeCommit: props.onResizeCommit,
    onResizeBusyEnd: props.onResizeBusyEnd
  }
  return (
    <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-surface">
      {props.view === 'month' && (
        <MonthView {...shared} {...props.drag} showWeekNumbers={props.showWeekNumbers}
          onSelectDate={props.onSelectDate} onStepMonths={props.onStepMonths} />
      )}
      {props.view === 'week' && (
        <WeekView {...timed} showWeekNumbers={props.showWeekNumbers}
          onPrevWeek={props.onPrev} onNextWeek={props.onNext} onGoToday={props.onGoToday}
          onDeleteOccurrence={props.onDeleteOccurrence} onDropOnAllDayLane={props.onDropOnAllDayLane} />
      )}
      {props.view === 'day' && <DayView {...timed} onPrevDay={props.onPrev} onNextDay={props.onNext} />}
      {props.view === 'year' && (
        <YearView anchorDate={props.anchorDate} occurrences={props.occurrences} showLunar={props.showLunar}
          onPrevYear={props.onPrev} onNextYear={props.onNext}
          onSelectMonth={props.onSelectYearMonth} onSelectDate={props.onSelectYearDate} />
      )}
      {props.view === 'list' && <ListView {...shared} onAddEvent={props.onAddEvent} onNearEdge={props.onListEdge} />}
    </main>
  )
}
