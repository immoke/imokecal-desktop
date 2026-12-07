import React, { useState, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Search,
  MapPin,
  Clock,
  Users,
  X,
  ArrowRight
} from 'lucide-react'
import { DateTime } from 'luxon'
import type { Calendar, EventSearchResult } from '@shared/event-model'
import { formatClockTime, type TimeFormatPref } from '@shared/time-format'
import { DEFAULT_APP_SETTINGS } from '@shared/settings-contract'
import { useDisplayPreferences } from '../context/DisplayPreferencesContext'

/** The dates a search result stands for: a series' date nearest to now, else its own. */
function resultSpan(event: EventSearchResult): { startUtc: string; endUtc: string; allDay: boolean } {
  const occ = event.occurrence
  return occ
    ? { startUtc: occ.startUtc, endUtc: occ.endUtc, allDay: occ.allDay }
    : { startUtc: event.dtStartUtc, endUtc: event.dtEndUtc, allDay: event.allDay }
}

/**
 * When a search result is, as the list shows it. An all-day event is a
 * floating date parked at UTC midnight, so its date is read in UTC: in this
 * computer's zone it was the day before west of GMT.
 */
export function resultWhen(
  event: EventSearchResult,
  timeFormat: TimeFormatPref,
  allDaySuffix: string,
  dateFormat = DEFAULT_APP_SETTINGS.dateFormat
): string {
  const span = resultSpan(event)
  if (span.allDay) {
    return `${DateTime.fromISO(span.startUtc, { zone: 'utc' }).toFormat(dateFormat)} (${allDaySuffix})`
  }
  const dt = DateTime.fromISO(span.startUtc)
  const endDt = DateTime.fromISO(span.endUtc)
  return `${dt.toFormat(dateFormat)} ${formatClockTime(dt, timeFormat)} – ${formatClockTime(endDt, timeFormat)}`
}

/** The day the calendar goes to for a result: the date it shows (see resultWhen). */
export function resultDate(event: EventSearchResult): string {
  const span = resultSpan(event)
  return span.allDay
    ? span.startUtc.slice(0, 10)
    : DateTime.fromISO(span.startUtc).toISODate() || span.startUtc.slice(0, 10)
}

interface SearchPaletteModalProps {
  isOpen: boolean
  onOpen: () => void
  onClose: () => void
  calendars: Calendar[]
  onSelectEvent: (event: EventSearchResult, targetDate: string) => void
}

export const SearchPaletteModal: React.FC<SearchPaletteModalProps> = ({
  isOpen,
  onOpen,
  onClose,
  calendars,
  onSelectEvent
}) => {
  const { t } = useTranslation()
  const { timeFormat, dateFormat } = useDisplayPreferences()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<EventSearchResult[]>([])
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [isLoading, setIsLoading] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  const calendarMap = new Map(calendars.map((c) => [c.id, c]))

  /** An empty search shows nothing, not what the last one found. */
  function changeQuery(next: string): void {
    setQuery(next)
    setIsLoading(Boolean(next.trim()))
    if (!next.trim()) setResults([])
  }

  // Opening starts at the top; closing forgets the search. Adjusted while
  // rendering rather than in an effect, so neither shows for a frame.
  const [wasOpen, setWasOpen] = useState(isOpen)
  if (wasOpen !== isOpen) {
    setWasOpen(isOpen)
    if (isOpen) setSelectedIndex(0)
    else changeQuery('')
  }

  useEffect(() => {
    if (isOpen) inputRef.current?.focus()
    else inputRef.current?.blur()
  }, [isOpen])

  useEffect(() => {
    if (!isOpen) return
    const closeOutside = (event: PointerEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) onClose()
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [isOpen, onClose])

  // Real-time search query
  useEffect(() => {
    const trimmed = query.trim()
    if (!isOpen || !trimmed) return

    // A search still running when the query changes must not land after the
    // newer one.
    let stale = false
    const timer = setTimeout(async () => {
      if (!window.imokecal?.events?.search) {
        setIsLoading(false)
        return
      }
      try {
        const res = await window.imokecal.events.search(trimmed, 30)
        if (stale) return
        setResults(res)
        setSelectedIndex(0)
      } catch {
        // Keep the previous results; the next keystroke searches again.
      } finally {
        if (!stale) setIsLoading(false)
      }
    }, 150)

    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [query, isOpen])

  // Keyboard navigation
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' && results.length > 0) {
      e.preventDefault()
      setSelectedIndex((prev) => (prev < results.length - 1 ? prev + 1 : 0))
    } else if (e.key === 'ArrowUp' && results.length > 0) {
      e.preventDefault()
      setSelectedIndex((prev) => (prev > 0 ? prev - 1 : results.length - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (results[selectedIndex]) {
        handleSelect(results[selectedIndex])
      }
    } else if (e.key === 'Escape' && isOpen) {
      e.preventDefault()
      e.stopPropagation()
      onClose()
    }
  }

  const handleSelect = (event: EventSearchResult) => {
    onSelectEvent(event, resultDate(event))
    onClose()
  }

  return (
    <div ref={rootRef} className="relative w-full min-w-0" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) onClose()
    }}>
      <div className="flex h-8 w-full items-center gap-2 rounded-md border border-hairline bg-sidebar px-2.5 focus-within:border-accent">
        <Search className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
        <input
          ref={inputRef}
          type="search"
          value={query}
          onFocus={onOpen}
          onChange={(e) => changeQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={t('search.placeholder')}
          aria-label={t('actions.search')}
          className="w-full min-w-0 bg-transparent text-sm text-primary outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button type="button" aria-label={t('ui.clear')} onMouseDown={(event) => event.preventDefault()}
            onClick={() => { changeQuery(''); inputRef.current?.focus() }}
            className="shrink-0 cursor-pointer rounded p-0.5 text-muted hover:text-primary">
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {isOpen && query.trim() && (
        <div aria-label={t('actions.search')} className="absolute top-full left-1/2 z-50 mt-1.5 max-h-[65vh] w-md max-w-[90vw] -translate-x-1/2 space-y-1 overflow-y-auto rounded-lg border border-hairline bg-dialog p-2 shadow-xl">
          {/* The last results stay up while the next search runs: hiding them
              behind this made the list flicker on every keystroke. */}
          {isLoading && results.length === 0 && (
            <div className="p-8 text-center text-xs text-slate-400">{t('search.searching')}</div>
          )}

          {!isLoading && query.trim() && results.length === 0 && (
            <div className="p-8 text-center text-xs text-slate-500">
              {t('search.noResults')}
            </div>
          )}

          {results.map((evt, idx) => {
            const cal = calendarMap.get(evt.calendarId)
            const calColor = evt.color || cal?.color || '#6366f1'
            const isSelected = idx === selectedIndex

            return (
              <div
                key={evt.id}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => handleSelect(evt)}
                onMouseEnter={() => setSelectedIndex(idx)}
                className={`p-3 rounded-xl cursor-pointer transition-all flex items-start justify-between gap-3 ${
                  isSelected
                    ? 'bg-indigo-50 dark:bg-indigo-600/20 border border-indigo-200 dark:border-indigo-500/40 text-slate-900 dark:text-slate-100'
                    : 'hover:bg-slate-100/70 dark:hover:bg-slate-800/40 border border-transparent text-slate-700 dark:text-slate-300'
                }`}
              >
                <div className="min-w-0 space-y-1 flex-1">
                  <div className="flex items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: calColor }}
                    />
                    <span className="font-semibold text-sm text-slate-800 dark:text-slate-100 truncate">
                      {evt.title || t('common.untitled')}
                    </span>
                    {cal && (
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800/80 font-medium">
                        {cal.name}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                    <span className="flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
                      {resultWhen(evt, timeFormat, t('search.allDaySuffix'), dateFormat)}
                    </span>

                    {evt.location && (
                      <span className="flex items-center gap-1 truncate max-w-xs">
                        <MapPin className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
                        <span className="truncate">{evt.location}</span>
                      </span>
                    )}

                    {evt.attendees && evt.attendees.length > 0 && (
                      <span className="flex items-center gap-1">
                        <Users className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
                        <span>{t('search.attendees', { count: evt.attendees.length })}</span>
                      </span>
                    )}
                  </div>
                </div>

                <div className="shrink-0 flex items-center self-center text-slate-400 group-hover:text-slate-600 dark:group-hover:text-slate-200">
                  <div
                    className={`p-1.5 rounded-lg ${
                      isSelected ? 'bg-indigo-600 text-white shadow-xs' : 'text-slate-400'
                    }`}
                  >
                    <ArrowRight className="h-4 w-4" />
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export default SearchPaletteModal
