import React from 'react'
import { DateTime } from 'luxon'
import { formatClockTime } from '@shared/time-format'
import { useDisplayPreferences } from '../context/DisplayPreferencesContext'

interface HourGutterProps {
  hours: number[]
  hourHeight: number
  /** Day the labels are computed from. */
  referenceDay: DateTime
  /** Day view uses slightly roomier type than the denser week grid. */
  dense?: boolean
}

/** The hour labels down the left edge of the Day and Week grids. */
export const HourGutter: React.FC<HourGutterProps> = ({
  hours,
  hourHeight,
  referenceDay,
  dense = false
}) => {
  const { timeFormat } = useDisplayPreferences()
  const startOfDay = referenceDay.startOf('day')

  return (
    <div className="bg-app pr-2 text-right select-none min-w-0">
      {hours.map((hour) => {
        // Set the wall-clock hour: adding hours skips a label on a DST change.
        const time = startOfDay.set({ hour, minute: 0, second: 0, millisecond: 0 })
        return (
          <div
            key={hour}
            style={{ height: hourHeight }}
            className={'flex flex-col items-end leading-none ' + (hour === 0 ? 'pt-1' : '-translate-y-2')}
          >
            <span className={'font-medium font-mono tabular-nums text-primary/85 truncate ' + (dense ? 'text-xs' : 'text-[11px]')}>
              {formatClockTime(time, timeFormat)}
            </span>
          </div>
        )
      })}
    </div>
  )
}

export default HourGutter
