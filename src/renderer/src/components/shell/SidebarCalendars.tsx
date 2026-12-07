import { LEGACY_SLUG } from '@shared/app-identity'
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, ChevronDown, ChevronRight, Download, Eye, MoreHorizontal, Pencil, Plus, RefreshCw, Settings2, Focus, Trash2 } from 'lucide-react'
import type { Calendar, CalendarAccount } from '@shared/event-model'
import {
  canRemoveLocalCalendar,
  classifySyncError,
  groupCalendars,
  isWritableCalendar,
  showAllChanges,
  showOnlyChanges,
  type CalendarGroup
} from '../../lib/account-display'
import { CalendarRow, ColorPalette } from '../accounts/CalendarToggle'
import ProviderMark from '../accounts/ProviderMark'
import { showFriendlyError, toast } from '../ui'
import { useSyncStatus } from '../../hooks/use-sync-status'

interface SidebarCalendarsProps {
  sectionCollapsed: boolean
  onToggleSection: () => void
  accounts: CalendarAccount[]
  calendars: Calendar[]
  onToggleVisibility: (cal: Calendar) => void
  onSetVisibility: (changes: { id: string; isVisible: boolean }[]) => void
  onChangeColor: (cal: Calendar, hex: string) => void
  /** Opens the accounts dialog, on this account's page when one is given -
   *  or, for `'subscriptions'`, on the subscriptions page. */
  onOpenAccount: (accountId: string | null) => void
  onAddCalendar: (accountId?: string) => void
  onDeleteCalendar: (calendar: Calendar, synology: boolean) => void
  onRenameCalendar: (calendar: Calendar, synology: boolean) => void
}

const COLLAPSED_KEY = 'imokecal.sidebar.collapsedGroups'

function readCollapsed(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? localStorage.getItem(LEGACY_SLUG + '.sidebar.collapsedGroups') ?? '[]'))
  } catch {
    return new Set()
  }
}

/**
 * The calendar list under the mini calendar. Showing or hiding a calendar used
 * to mean Settings, then Calendars, then a checkbox; now it is one click where
 * the calendar is, grouped by account the way OneCalendar's list is.
 */
export const SidebarCalendars: React.FC<SidebarCalendarsProps> = ({
  sectionCollapsed,
  onToggleSection,
  accounts,
  calendars,
  onToggleVisibility,
  onSetVisibility,
  onChangeColor,
  onOpenAccount,
  onAddCalendar,
  onDeleteCalendar,
  onRenameCalendar
}) => {
  const { t } = useTranslation()
  const [collapsed, setCollapsed] = useState<Set<string>>(readCollapsed)
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [synologyAccounts, setSynologyAccounts] = useState<Set<string>>(() => new Set())

  useEffect(() => {
    let active = true
    void window.imokecal?.calendars?.synologyAccounts?.().then((available) => {
      if (active) setSynologyAccounts(new Set(available.map(({ id }) => id)))
    }).catch(() => {
      if (active) setSynologyAccounts(new Set())
    })
    return () => { active = false }
  }, [accounts])
  const groups = groupCalendars(accounts, calendars).filter((g) => g.calendars.length > 0 || synologyAccounts.has(g.key))
  const anyHidden = calendars.some((c) => !c.isVisible)
  const accountErrors = useSyncStatus().status?.accountErrors ?? {}

  const toggleGroup = (key: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      try {
        localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]))
      } catch {
        // A convenience only: the list still works without remembering.
      }
      return next
    })
  }

  const groupLabel = (group: CalendarGroup) =>
    group.kind === 'local'
      ? t('calendarList.thisComputer')
      : group.kind === 'holidays'
        ? t('holidays.title')
        : group.kind === 'subscription'
          ? t('subscriptions.title')
          : group.account?.name || t(`addAccount.providers.${group.kind}.title`)

  return (
    <section className="flex shrink-0 flex-col gap-1" aria-label={t('calendarList.title')}>
      <div className="flex items-center justify-between px-1.5">
        <button type="button" aria-expanded={!sectionCollapsed} onClick={onToggleSection}
          className="flex min-h-6 flex-1 cursor-pointer items-center gap-1.5 text-left text-xs font-medium text-secondary hover:text-primary">
          {sectionCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          {t('calendarList.title')}
        </button>
        <button
          type="button"
          className="gc-icon-btn h-6 w-6"
          onClick={() => onAddCalendar()}
          title={t('calendarList.createCalendar')}
          aria-label={t('calendarList.createCalendar')}
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      {!sectionCollapsed && groups.map((group) => {
        const isCollapsed = collapsed.has(group.key)
        const syncError = group.account ? accountErrors[group.account.id] : undefined
        const synology = synologyAccounts.has(group.key)
        return (
          <div key={group.key}>
            <div className="flex items-center">
              <button
                type="button"
                onClick={() => toggleGroup(group.key)}
                className="flex min-w-0 flex-1 items-center gap-1.5 px-1.5 py-1 text-left text-[11px] font-medium text-muted transition-colors hover:text-primary"
                title={group.account?.email || undefined}
                aria-expanded={!isCollapsed}
              >
                {isCollapsed ? <ChevronRight className="h-3 w-3 shrink-0" /> : <ChevronDown className="h-3 w-3 shrink-0" />}
                <ProviderMark kind={group.kind} size="sm" />
                <span className="min-w-0 flex-1 truncate">{groupLabel(group)}</span>
              </button>
              {syncError && (
                <button
                  type="button"
                  className="gc-icon-btn mr-1 h-5 w-5 shrink-0 text-today"
                  title={t(`accounts.syncProblems.${classifySyncError(syncError)}`)}
                  aria-label={t(`accounts.syncProblems.${classifySyncError(syncError)}`)}
                  onClick={() => onOpenAccount(group.account!.id)}
                >
                  <AlertTriangle className="h-3 w-3" />
                </button>
              )}
              {synology && (
                <button type="button" className="gc-icon-btn h-6 w-6 shrink-0"
                  onClick={() => onAddCalendar(group.key)}
                  title={t('calendarList.createCalendarIn', { name: groupLabel(group) })}
                  aria-label={t('calendarList.createCalendarIn', { name: groupLabel(group) })}>
                  <Plus className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {!isCollapsed &&
              group.calendars.map((cal) => (
                <CalendarRow
                  key={cal.id}
                  calendar={cal}
                  dense
                  onToggle={() => onToggleVisibility(cal)}
                  onContextMenu={(event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    setMenuFor(cal.id)
                  }}
                  trailing={
                    <CalendarMenu
                      open={menuFor === cal.id}
                      onOpenChange={(open) => setMenuFor(open ? cal.id : null)}
                      label={t('calendarList.more', { name: cal.name })}
                    >
                      {((group.kind === 'local' || synology) && isWritableCalendar(cal) || group.kind === 'subscription') && (
                        <MenuItem icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => {
                          setMenuFor(null)
                          onRenameCalendar(cal, synology)
                        }}>
                          {t('accounts.renameCalendar')}
                        </MenuItem>
                      )}
                      <MenuItem
                        icon={<Focus className="h-3.5 w-3.5" />}
                        onClick={() => {
                          onSetVisibility(showOnlyChanges(calendars, cal.id))
                          setMenuFor(null)
                        }}
                      >
                        {t('calendarList.showOnly')}
                      </MenuItem>
                      {anyHidden && (
                        <MenuItem
                          icon={<Eye className="h-3.5 w-3.5" />}
                          onClick={() => {
                            onSetVisibility(showAllChanges(calendars))
                            setMenuFor(null)
                          }}
                        >
                          {t('calendarList.showAll')}
                        </MenuItem>
                      )}
                      <div className="my-1 border-t border-hairline" />
                      <div className="px-2 pt-1 text-[10px] font-medium text-muted">{t('calendarList.color')}</div>
                      <ColorPalette
                        calendar={cal}
                        calendars={calendars}
                        onPick={(hex) => {
                          onChangeColor(cal, hex)
                          setMenuFor(null)
                        }}
                      />
                      <div className="my-1 border-t border-hairline" />
                      {cal.subscriptionUrl && (
                        <MenuItem
                          icon={<RefreshCw className="h-3.5 w-3.5" />}
                          onClick={() => {
                            setMenuFor(null)
                            window.imokecal?.subscriptions
                              ?.refresh(cal.id)
                              .catch((err) => showFriendlyError(err, t('subscriptions.refreshFailed')))
                          }}
                        >
                          {t('subscriptions.refresh')}
                        </MenuItem>
                      )}
                      <MenuItem
                        icon={<Download className="h-3.5 w-3.5" />}
                        onClick={() => {
                          setMenuFor(null)
                          void exportCalendar(cal.id, t)
                        }}
                      >
                        {t('ics.exportCalendar')}
                      </MenuItem>
                      <MenuItem
                        icon={<Settings2 className="h-3.5 w-3.5" />}
                        onClick={() => {
                          setMenuFor(null)
                          onOpenAccount(group.kind === 'subscription' ? group.key : (group.account?.id ?? null))
                        }}
                      >
                        {group.kind === 'subscription'
                          ? t('subscriptions.manage')
                          : t('calendarList.accountSettings')}
                      </MenuItem>
                      {(Boolean(cal.subscriptionUrl || cal.holidayType) ||
                        group.kind === 'local' && canRemoveLocalCalendar(cal, calendars) ||
                        synology && isWritableCalendar(cal)) && (
                        <MenuItem icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => {
                          setMenuFor(null)
                          onDeleteCalendar(cal, synology)
                        }}>
                          {t(cal.subscriptionUrl || cal.holidayType ? 'subscriptions.unsubscribe' : 'accounts.deleteCalendar')}
                        </MenuItem>
                      )}
                    </CalendarMenu>
                  }
                />
              ))}
          </div>
        )
      })}
    </section>
  )
}

const MENU_WIDTH = 224

/** Save a calendar as an .ics file, to move it into another app or keep a copy. */
async function exportCalendar(calendarId: string, t: (key: string, vars?: Record<string, unknown>) => string): Promise<void> {
  try {
    const result = await window.imokecal?.ics?.exportIcs(calendarId)
    if (result?.success) toast.success(t('ics.exported'), { description: result.filePath })
  } catch (err) {
    showFriendlyError(err, t('ics.exportFailed'))
  }
}

/**
 * The "⋯" on a calendar row and the menu it opens. Closes on Escape or a click
 * elsewhere. The menu is portalled to <body>: the sidebar scrolls, and a menu
 * drawn inside it was clipped by that scroller near the bottom of the list.
 */
const CalendarMenu: React.FC<{
  open: boolean
  onOpenChange: (open: boolean) => void
  label: string
  children: React.ReactNode
}> = ({ open, onOpenChange, label, children }) => {
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null)

  useLayoutEffect(() => {
    if (!open || !buttonRef.current) return
    const r = buttonRef.current.getBoundingClientRect()
    const left = Math.max(8, Math.min(r.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8))
    // Open upwards when the row is in the lower part of the window.
    setPos(r.bottom > window.innerHeight * 0.55 ? { left, bottom: window.innerHeight - r.top + 4 } : { left, top: r.bottom + 4 })
  }, [open])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (!menuRef.current?.contains(target) && !buttonRef.current?.contains(target)) onOpenChange(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // This menu is the top layer: App's Escape handling must not also act.
        e.stopPropagation()
        onOpenChange(false)
      }
    }
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open, onOpenChange])

  return (
    <div className="shrink-0">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => onOpenChange(!open)}
        className={`gc-focus-ring flex h-5 w-5 items-center justify-center text-muted transition-opacity hover:text-primary focus:opacity-100 group-hover:opacity-100 ${
          open ? 'opacity-100' : 'opacity-0'
        }`}
        style={{ borderRadius: 'var(--radius-control)' }}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <MoreHorizontal className="h-3.5 w-3.5" />
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            className="fixed z-50 border border-hairline bg-dialog py-1 shadow-lg select-none"
            style={{ ...pos, width: MENU_WIDTH, borderRadius: 'var(--radius-dialog)' }}
          >
            {children}
          </div>,
          document.body
        )}
    </div>
  )
}

const MenuItem: React.FC<{ icon: React.ReactNode; onClick: () => void; children: React.ReactNode }> = ({
  icon,
  onClick,
  children
}) => (
  <button
    type="button"
    role="menuitem"
    onClick={onClick}
    className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-primary transition-colors hover:bg-hover"
  >
    <span className="text-muted">{icon}</span>
    {children}
  </button>
)

export default SidebarCalendars
