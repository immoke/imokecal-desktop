import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { DateTime, Info } from 'luxon'
import { X } from 'lucide-react'
import { useDialogFocus } from '../hooks/use-dialog-focus'

const units = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'] as const
const weekdays = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const
type Unit = typeof units[number]
type End = 'never' | 'afterCount' | 'onDate'

export interface CustomRecurrence {
  unit: Unit
  interval: number
  days: string[]
  monthMode: 'day' | 'weekday'
  monthDay: number
  position: number
  weekday: string
  end: End
  count: number
  until: string
}

export function customRecurrenceFromRule(
  parts: Record<string, string>,
  start: DateTime,
  zone: string
): CustomRecurrence {
  const unit = units.find((value) => value === parts.FREQ) ?? 'WEEKLY'
  const startWeekday = weekdays[start.weekday % 7]
  const ordinal = /^([1-5])([A-Z]{2})$/.exec(parts.BYDAY ?? '')
  const weekday = weekdays.find((value) => value === (ordinal?.[2] ?? parts.BYDAY))
  const position = Number(ordinal?.[1] ?? parts.BYSETPOS)
  const days = weekdays.filter((day) => parts.BYDAY?.split(',').includes(day))
  const until = parts.UNTIL ? DateTime.fromISO(parts.UNTIL, { zone }).toISODate() : null
  return {
    unit,
    interval: Number(parts.INTERVAL) || 1,
    days: days.length > 0 ? days : [startWeekday],
    monthMode: weekday && position >= 1 && position <= 5 ? 'weekday' : 'day',
    monthDay: Number(parts.BYMONTHDAY) >= 1 && Number(parts.BYMONTHDAY) <= 31 ? Number(parts.BYMONTHDAY) : start.day,
    position: position >= 1 && position <= 5 ? position : Math.ceil(start.day / 7),
    weekday: weekday ?? startWeekday,
    end: until ? 'onDate' : parts.COUNT ? 'afterCount' : 'never',
    count: Number(parts.COUNT) || 1,
    until: until ?? start.toISODate()!
  }
}

export function formatCustomRecurrence(value: CustomRecurrence, allDay: boolean, zone: string): string {
  const parts = ['FREQ=' + value.unit]
  if (value.interval > 1) parts.push('INTERVAL=' + value.interval)
  if (value.unit === 'WEEKLY') parts.push('BYDAY=' + weekdays.filter((day) => value.days.includes(day)).join(','))
  if (value.unit === 'MONTHLY') {
    if (value.monthMode === 'day') parts.push('BYMONTHDAY=' + value.monthDay)
    else parts.push('BYDAY=' + value.weekday, 'BYSETPOS=' + value.position)
  }
  if (value.end === 'afterCount') parts.push('COUNT=' + value.count)
  if (value.end === 'onDate') {
    const until = DateTime.fromISO(value.until, { zone })
    parts.push('UNTIL=' + (allDay ? until.toFormat('yyyyMMdd') : until.endOf('day').toUTC().toFormat("yyyyMMdd'T'HHmmss'Z'")))
  }
  return parts.join(';')
}

interface Props {
  initial: CustomRecurrence
  startDate: string
  complexRule: boolean
  onClose: () => void
  onApply: (value: CustomRecurrence) => void
}

const control = 'gc-input min-w-0 px-2 py-1.5 scheme-light dark:scheme-dark'

export function CustomRecurrenceDialog({ initial, startDate, complexRule, onClose, onApply }: Props) {
  const { t, i18n } = useTranslation()
  const { ref, onKeyDown } = useDialogFocus<HTMLFormElement>()
  const [value, setValue] = useState(initial)
  function change<K extends keyof CustomRecurrence>(key: K, next: CustomRecurrence[K]): void {
    setValue((previous) => ({ ...previous, [key]: next }))
  }

  const when = Info.weekdays('long', { locale: i18n.language })
  const compactDays = Info.weekdays('narrow', { locale: i18n.language })
  const weekdayLabel = (code: string) => when[(weekdays.indexOf(code as typeof weekdays[number]) + 6) % 7]
  const unitLabel = t(`editor.customRepeat.units.${value.unit}`, { count: value.interval })
  const repeat = t('editor.customRepeat.every', { count: value.interval, unit: unitLabel })
  const pattern = value.unit === 'WEEKLY'
    ? t('editor.customRepeat.onWeekdays', { days: weekdays.filter((day) => value.days.includes(day)).map(weekdayLabel).join(i18n.language === 'zh-CN' ? '、' : ', ') })
    : value.unit !== 'MONTHLY' ? '' : value.monthMode === 'day'
      ? t('editor.customRepeat.onMonthDay', { day: value.monthDay })
      : t('editor.customRepeat.onMonthWeekday', { ordinal: t(`editor.customRepeat.ordinal.${value.position}`), weekday: weekdayLabel(value.weekday) })
  const end = value.end === 'never' ? '' : value.end === 'afterCount'
    ? t('editor.customRepeat.endsCount', { count: value.count })
    : t('editor.customRepeat.endsDate', { date: value.until })
  const valid = Number.isInteger(value.interval) && value.interval >= 1 &&
    (value.unit !== 'WEEKLY' || value.days.length > 0) &&
    (value.end !== 'afterCount' || Number.isInteger(value.count) && value.count >= 1) &&
    (value.end !== 'onDate' || DateTime.fromISO(value.until).isValid && value.until >= startDate)
  const title = t('editor.customRepeat.title')

  return (
    <div className="gc-overlay z-[70]" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose()
    }}>
      <form ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}
        className="gc-dialog w-full max-w-md"
        onKeyDown={(event) => {
          onKeyDown(event)
          if (event.key === 'Escape') {
            event.stopPropagation()
            onClose()
          }
        }}
        onSubmit={(event) => { event.preventDefault(); if (valid) onApply(value) }}>
        <header className="flex items-center justify-between border-b border-hairline px-5 py-3">
          <h2 className="text-sm font-semibold">{title}</h2>
          <button type="button" className="gc-icon-btn" aria-label={t('common.close')} onClick={onClose}><X size={16} /></button>
        </header>
        <div className="grid gap-5 overflow-y-auto px-5 py-4 text-sm">
          {complexRule && <p className="text-xs text-secondary">{t('editor.customRepeat.complex')}</p>}
          <fieldset className="grid grid-cols-[minmax(4.5rem,1fr)_2fr] gap-2">
            <legend className="pb-2 font-medium">{t('editor.customRepeat.period')}</legend>
            <input className={control} type="number" min={1} step={1} required value={value.interval || ''}
              aria-label={t('editor.customRepeat.interval')} onChange={(event) => change('interval', Number(event.target.value))} />
            <select className={control} aria-label={t('editor.customRepeat.unit')} value={value.unit}
              onChange={(event) => change('unit', event.target.value as Unit)}>
              {units.map((unit) => <option key={unit} value={unit}>{t(`editor.customRepeat.units.${unit}`, { count: 1 })}</option>)}
            </select>
          </fieldset>
          {value.unit === 'WEEKLY' && (
            <fieldset className="flex flex-wrap gap-1.5">
              <legend className="pb-2 font-medium">{t('editor.customRepeat.weekdays')}</legend>
              {weekdays.map((day, index) => {
                const selected = value.days.includes(day)
                return <button key={day} type="button" aria-label={weekdayLabel(day)} aria-pressed={selected}
                  className={'h-8 w-8 cursor-pointer rounded-full border border-hairline ' + (selected ? 'bg-accent text-white' : 'hover:bg-hover')}
                  onClick={() => change('days', selected ? value.days.filter((item) => item !== day) : [...value.days, day])}>
                  {compactDays[(index + 6) % 7]}
                </button>
              })}
            </fieldset>
          )}
          {value.unit === 'MONTHLY' && (
            <fieldset className="grid gap-2">
              <legend className="pb-2 font-medium">{t('editor.customRepeat.monthPattern')}</legend>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2">
                  <input type="radio" name="month-pattern" checked={value.monthMode === 'day'} onChange={() => change('monthMode', 'day')} />
                  {t('editor.customRepeat.monthDay')}
                </label>
                <select className={control} aria-label={t('editor.customRepeat.dayNumber')} value={value.monthDay}
                  disabled={value.monthMode !== 'day'} onChange={(event) => change('monthDay', Number(event.target.value))}>
                  {Array.from({ length: 31 }, (_, index) => <option key={index + 1}>{index + 1}</option>)}
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2">
                  <input type="radio" name="month-pattern" checked={value.monthMode === 'weekday'} onChange={() => change('monthMode', 'weekday')} />
                  {t('editor.customRepeat.monthWeekday')}
                </label>
                <select className={control} aria-label={t('editor.customRepeat.weekNumber')} value={value.position}
                  disabled={value.monthMode !== 'weekday'} onChange={(event) => change('position', Number(event.target.value))}>
                  {[1, 2, 3, 4, 5].map((position) => <option key={position} value={position}>{t(`editor.customRepeat.ordinal.${position}`)}</option>)}
                </select>
                <select className={control} aria-label={t('editor.repeatWeekday')} value={value.weekday}
                  disabled={value.monthMode !== 'weekday'} onChange={(event) => change('weekday', event.target.value)}>
                  {weekdays.map((day) => <option key={day} value={day}>{weekdayLabel(day)}</option>)}
                </select>
              </div>
            </fieldset>
          )}
          <fieldset className="grid grid-cols-[minmax(5.5rem,auto)_1fr] items-center gap-2">
            <legend className="pb-2 font-medium">{t('editor.repeatEnds')}</legend>
            <label className="col-span-2 flex min-h-8 items-center gap-2">
              <input type="radio" name="repeat-end" checked={value.end === 'never'} onChange={() => change('end', 'never')} />
              {t('editor.repeatEndsNever')}
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="repeat-end" checked={value.end === 'afterCount'} onChange={() => change('end', 'afterCount')} />
              {t('editor.repeatEndsAfter')}
            </label>
            <input className={control} type="number" min={1} step={1} required disabled={value.end !== 'afterCount'} value={value.count || ''}
              aria-label={t('editor.customRepeat.count')} onChange={(event) => change('count', Number(event.target.value))} />
            <label className="flex items-center gap-2">
              <input type="radio" name="repeat-end" checked={value.end === 'onDate'} onChange={() => change('end', 'onDate')} />
              {t('editor.repeatEndsOnDate')}
            </label>
            <input className={control} type="date" min={startDate} required disabled={value.end !== 'onDate'} value={value.until}
              aria-label={t('editor.customRepeat.until')} onChange={(event) => change('until', event.target.value)} />
          </fieldset>
          <p className="rounded-md bg-sidebar px-3 py-2 text-xs text-secondary" aria-live="polite">
            {[repeat, pattern, end].filter(Boolean).join(i18n.language === 'zh-CN' ? '，' : ', ')}
          </p>
        </div>
        <footer className="flex justify-end gap-2 border-t border-hairline px-5 py-3">
          <button type="button" className="gc-btn" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" className="gc-btn-primary" disabled={!valid}>{t('editor.customRepeat.apply')}</button>
        </footer>
      </form>
    </div>
  )
}
