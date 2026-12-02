import React from 'react'
import { useTranslation } from 'react-i18next'
import { chineseLunarLabel, englishLunarLabel, lunarRuleForDate } from '@shared/lunar-calendar'

interface LunarLabelProps {
  day: number
  month: number
  year: number
  className?: string
  /** Show the lunar month even on an ordinary day (used for Monday in Week view). */
  forceMonth?: boolean
  /** Always show day/month, spelled out (day X, month Y) - for List view's full date line. */
  full?: boolean
  /** 'chip' marks the 1st and 15th with a tinted chip and a moon glyph; 'text' only
   *  colours them, for cells too small to hold a chip (Year view). */
  variant?: 'chip' | 'text'
}

/** The 1st and 15th of the lunar month. */
type MoonPhase = 'new' | 'full'

const PHASE_CLASSES: Record<MoonPhase, { text: string; chip: string }> = {
  new: { text: 'text-moon-new', chip: 'bg-moon-new/15 text-moon-new' },
  full: { text: 'text-moon-full', chip: 'bg-moon-full/15 text-moon-full' }
}

/** ○ for the new moon, ● for the full moon: the shape tells the two apart even
 *  where their colours do not (colour blindness, a dim screen, a busy background). */
const MoonGlyph: React.FC<{ phase: MoonPhase }> = ({ phase }) => (
  <span
    aria-hidden
    className={`inline-block h-2 w-2 shrink-0 rounded-full ${
      phase === 'full' ? 'bg-current' : 'border-[1.5px] border-current'
    }`}
  />
)

/**
 * The lunar date under or beside a solar one. Ordinary days are muted text;
 * the 1st and 15th are marked the same way in every
 * view, in colours of their own (never today's red, which belongs to today).
 */
export const LunarLabel: React.FC<LunarLabelProps> = ({
  day,
  month,
  year,
  className = '',
  forceMonth = false,
  full = false,
  variant = 'chip'
}) => {
  const { i18n } = useTranslation()
  if (i18n.language.startsWith('zh')) {
    const { label, title } = chineseLunarLabel(day, month, year, full || forceMonth)
    return <span className={`text-[10px] tracking-tight text-muted ${className}`} title={title}>{label}</span>
  }
  const lunar = lunarRuleForDate(day, month, year)
  const phase: MoonPhase | null = lunar.day === 1 ? 'new' : lunar.day === 15 ? 'full' : null
  const newYear = lunar.day === 1 && lunar.month === 1 && !lunar.leap
  const label = newYear ? 'Lunar New Year' : englishLunarLabel(day, month, year, full || forceMonth)
  const date = i18n.t('ui.lunarFull', {
    day: lunar.day, month: lunar.month, leap: lunar.leap ? i18n.t('ui.lunarLeap') : ''
  })
  const title = phase
    ? `${i18n.t(newYear ? 'ui.lunarTet' : phase === 'new' ? 'ui.lunarNewMoon' : 'ui.lunarFullMoon')} · ${date}`
    : date

  if (!phase) {
    return (
      <span className={`text-[10px] tabular-nums tracking-tight text-muted ${className}`} title={title}>
        {label}
      </span>
    )
  }

  if (variant === 'text') {
    return (
      <span
        className={`text-[10px] font-semibold tabular-nums tracking-tight ${PHASE_CLASSES[phase].text} ${className}`}
        title={title}
      >
        {label}
      </span>
    )
  }

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-[3px] px-1.5 py-0.5 text-[11px] leading-none tabular-nums tracking-tight ${
        newYear ? 'font-bold' : 'font-semibold'
      } ${PHASE_CLASSES[phase].chip} ${className}`}
      title={title}
    >
      <MoonGlyph phase={phase} />
      {label}
    </span>
  )
}

export default LunarLabel
