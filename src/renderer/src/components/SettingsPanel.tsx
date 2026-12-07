import React from 'react'
import { useTranslation } from 'react-i18next'
import {
  X,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
  CalendarDays,
  Keyboard,
  AlertTriangle,
  Copyright,
  ExternalLink,
  Globe,
  HardDriveDownload,
  HardDriveUpload,
  FileUp,
  FileText,
  Camera,
  RefreshCw,
  ListChecks,
  Server
} from 'lucide-react'
import { useSettings } from '../context/SettingsContext'
import { useDialogFocus } from '../hooks/use-dialog-focus'
import { NumberInput, CustomSelect, TimePicker, toast } from './ui'
import { isTaskReminderTime } from '@shared/task-model'
import { SNAP_STEP_OPTIONS } from '../dnd/resize-math'
import { EVENT_LENGTH_OPTIONS, newEventMinutes } from '@shared/event-length'
import { ALL_DAY_REMINDER_PRESETS, TIMED_REMINDER_PRESETS } from '@shared/reminders'
import { reminderLabel } from '../lib/reminder-labels'
import { TIME_ZONE_NAMES, zoneLabel, zoneOptions } from '../lib/time-zones'
import { WEEK_START_CHOICES } from '@shared/week-start'
import { APP_LANGUAGES, isAppLocale } from '@shared/settings-contract'
import { CALENDAR_VIEWS } from '@shared/visible-range'
import { PROJECT_WEBSITE, REPOSITORY } from '@shared/app-identity'
import AppearanceSettings from './AppearanceSettings'
import NetworkSettings from './NetworkSettings'
import licenseText from '../../../../LICENSE?raw'

/** `null` is the panel's root list; anything else is the one level below it. */
export type SettingsSection = 'general' | 'calendar' | 'tasks' | 'network' | 'backup' | 'copyright'

const SECTIONS = [
  { id: 'general', label: 'settings.tabGeneral', icon: SlidersHorizontal },
  { id: 'calendar', label: 'settings.tabCalendar', icon: CalendarDays },
  { id: 'tasks', label: 'settings.tabTasks', icon: ListChecks },
  { id: 'network', label: 'settings.tabNetwork', icon: Globe },
  { id: 'backup', label: 'settings.tabBackup', icon: HardDriveDownload },
  { id: 'copyright', label: 'settings.tabCopyright', icon: Copyright }
] as const

interface SettingsPanelProps {
  isOpen: boolean
  section: SettingsSection | null
  onSectionChange: (section: SettingsSection | null) => void
  onClose: () => void

  /** Opens the accounts dialog, which owns calendars and accounts now. */
  onManageAccounts: () => void
  onManageTaskServers?: () => void

  onOpenShortcuts: () => void
  /** Pick .ics files to import. */
  onImportIcs: () => void
  /** Save a screenshot of the displayed week or month. */
  onScreenshot: () => void
  /** Replace everything with a backup (asks first, then restarts). */
  onRestoreBackup: () => void
  conflictCount?: number
  onOpenConflicts?: () => void

  appVersion: string
  platform: string
}

interface MenuButtonProps {
  icon: typeof SlidersHorizontal
  label: string
  onClick: () => void
  opensPage?: boolean
  shortcut?: string
}

const MenuButton = ({ icon: Icon, label, onClick, opensPage, shortcut }: MenuButtonProps) => (
  <button type="button" onClick={onClick}
    className="flex w-full items-center gap-2.5 rounded-[3px] px-2.5 py-2.5 text-left text-sm text-primary transition-colors hover:bg-hover">
    <Icon aria-hidden="true" className="h-4 w-4 shrink-0 text-muted" />
    <span className="flex-1 truncate">{label}</span>
    {shortcut && <span className="shrink-0 font-mono text-[11px] text-muted">{shortcut}</span>}
    {opensPage && <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />}
  </button>
)

/** One labelled control. Consistent rhythm across every section. */
const Row: React.FC<{ label: string; description?: string; children: React.ReactNode }> = ({ label, description, children }) => (
  <div className="flex items-start justify-between gap-3 border-b border-hairline py-3 last:border-b-0">
    <div className="min-w-0 pt-0.5">
      <div className="text-sm text-primary">{label}</div>
      {description && <p className="mt-0.5 text-xs text-muted">{description}</p>}
    </div>
    <div className="shrink-0">{children}</div>
  </div>
)

const Toggle: React.FC<{ on: boolean; onChange: (next: boolean) => void; label?: string }> = ({ on, onChange, label }) => {
  const { t } = useTranslation()
  return (
    <button type="button" className={on ? 'gc-btn-primary' : 'gc-btn'} aria-label={label}
      aria-pressed={label ? on : undefined} onClick={() => onChange(!on)}>
      {on ? t('common.on') : t('common.off')}
    </button>
  )
}

/** "Restore from backup", asked here first: it replaces everything. In the
 *  panel's own style - a native confirm matched nothing else in the app. */
export const RestoreBackupRow: React.FC<{ onRestore: () => void; initiallyAsking?: boolean }> = ({
  onRestore,
  initiallyAsking = false
}) => {
  const { t } = useTranslation()
  const [asking, setAsking] = React.useState(initiallyAsking)
  return (
    <>
      <button
        type="button"
        className="flex w-full items-center gap-2.5 rounded-[3px] px-2.5 py-2.5 text-left text-sm text-primary transition-colors hover:bg-hover"
        onClick={() => setAsking(true)}
      >
        <HardDriveUpload className="h-4 w-4 shrink-0 text-muted" />
        <span className="flex-1 truncate">{t('settings.restore')}</span>
      </button>
      {asking && (
        <div
          className="mx-2 mb-2 flex items-center gap-2 border border-today/40 px-3 py-2 text-xs"
          style={{ borderRadius: 'var(--radius-control)' }}
        >
          <span className="flex-1 text-primary">{t('settings.restoreConfirm')}</span>
          <button type="button" className="gc-btn" onClick={() => setAsking(false)}>
            {t('common.cancel')}
          </button>
          <button
            type="button"
            className="gc-btn text-today"
            onClick={() => {
              setAsking(false)
              onRestore()
            }}
          >
            {t('settings.restoreAction')}
          </button>
        </div>
      )}
    </>
  )
}

export const SettingsPanel: React.FC<SettingsPanelProps> = (props) => {
  const { t } = useTranslation()
  const { settings, setSetting, setLanguage } = useSettings()
  const { ref: dialogRef, onKeyDown: onDialogKeyDown } = useDialogFocus<HTMLDivElement>(props.isOpen)
  if (!props.isOpen) return null

  const activeSection = SECTIONS.find(({ id }) => id === props.section)
  const atRoot = !activeSection

  return (
    // Same presentation as the event editor's side panel: a light scrim with the
    // sheet sliding in from the right, rather than a centred modal.
    <div className="fixed inset-0 z-50 select-none bg-black/30"
      onClick={(e) => { if (e.target === e.currentTarget) props.onClose() }}>
      <div
        ref={dialogRef}
        className="gc-slide-right absolute top-0 right-0 flex h-full w-full max-w-[400px] flex-col overflow-hidden border-l border-hairline bg-dialog text-primary shadow-xl"
        role="dialog"
        aria-modal="true"
        aria-label={t('settings.title')}
        tabIndex={-1}
        onKeyDown={onDialogKeyDown}
      >
        <header className="flex shrink-0 items-center gap-1 border-b border-hairline px-2 py-2.5">
          {!atRoot && (
            <button
              type="button"
              className="gc-icon-btn"
              onClick={() => props.onSectionChange(null)}
              aria-label={t('common.back')}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          )}
          <h3 className={`flex-1 truncate text-sm font-semibold ${atRoot ? 'px-2' : ''}`}>
            {t(activeSection?.label ?? 'settings.title')}
          </h3>
          <button type="button" onClick={props.onClose} className="gc-icon-btn" aria-label={t('common.close')}>
            <X className="h-4 w-4" />
          </button>
        </header>

        <div key={props.section ?? 'root'} className="min-h-0 flex-1 overflow-y-auto">
          {atRoot ? (
            <div className="p-2">
              {SECTIONS.filter(({ id }) => id !== 'copyright').map(({ id, label, icon }) => (
                <MenuButton key={id} icon={icon} label={t(label)} opensPage onClick={() => props.onSectionChange(id)} />
              ))}
              <MenuButton icon={Camera} label={t('screenshot.menu')} shortcut="Ctrl+P" onClick={props.onScreenshot} />
              <MenuButton icon={FileText} label={t('settings.showLog')} onClick={async () => {
                const shown = await window.imokecal?.app?.showLogFile?.()
                if (shown === false) toast.error(t('settings.showLogFailed'))
              }} />
              <MenuButton icon={RefreshCw} label={t('settings.onlineUpdate')}
                onClick={() => void window.imokecal?.app.checkUpdate()} />
              <MenuButton icon={Copyright} label={t('settings.tabCopyright')} opensPage
                onClick={() => props.onSectionChange('copyright')} />
            </div>
          ) : (
            <div className="px-4 py-2">
              {props.section === 'general' && (
                <div>
                  <section className="border-b border-hairline py-3">
                    <h4 className="mb-3 text-sm font-semibold">{t('settings.appearance')}</h4>
                    <AppearanceSettings />
                  </section>
                  <Row label={t('settings.language')}>
                    <CustomSelect
                      value={settings.locale}
                      options={Object.entries(APP_LANGUAGES).map(([value, label]) => ({ value, label }))}
                      onChange={(value) => {
                        if (isAppLocale(value)) void setLanguage(value)
                      }}
                      align="right"
                    />
                  </Row>
                  <MenuButton icon={Keyboard} label={t('actions.keyboard')} opensPage onClick={props.onOpenShortcuts} />
                  <Row label={t('settings.timeFormat')}>
                    <div className="flex gap-1">
                      {(['24h', '12h'] as const).map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          className={settings.timeFormat === opt ? 'gc-btn-primary' : 'gc-btn'}
                          onClick={() => void setSetting('timeFormat', opt)}
                        >
                          {opt === '24h'
                            ? t('settings.timeFormat24h')
                            : t('settings.timeFormat12h')}
                        </button>
                      ))}
                    </div>
                  </Row>
                  <Row label={t('settings.showMiniCalendar')}>
                    <Toggle label={t('settings.showMiniCalendar')} on={settings.showMiniCalendar}
                      onChange={(next) => void setSetting('showMiniCalendar', next)} />
                  </Row>
                  <Row label={t('settings.launchAtLogin')}>
                    <Toggle on={settings.launchAtLogin} onChange={(next) => void setSetting('launchAtLogin', next)} />
                  </Row>
                  <Row label={t('settings.closeToTray')}>
                    <Toggle on={settings.closeToTray} onChange={(next) => void setSetting('closeToTray', next)} />
                  </Row>
                  <Row label={t('settings.autoHideHeader')}>
                    <Toggle on={settings.autoHideHeader} onChange={(next) => void setSetting('autoHideHeader', next)} />
                  </Row>
                  <Row label={t('settings.checkForUpdates')}>
                    <Toggle label={t('settings.checkForUpdates')} on={settings.checkForUpdates}
                      onChange={(next) => void setSetting('checkForUpdates', next)} />
                  </Row>
                </div>
              )}

              {props.section === 'network' && <NetworkSettings />}

              {props.section === 'tasks' && (
                <>
                  {props.onManageTaskServers && (
                    <MenuButton icon={Server} label={t('tasks.servers')} opensPage onClick={props.onManageTaskServers} />
                  )}
                  <section className="mt-3 border-t border-hairline pt-3">
                    <h4 className="text-sm font-semibold">{t('settings.taskView')}</h4>
                    <Row label={t('tasks.showOnCalendar')}>
                      <Toggle label={t('tasks.showOnCalendar')} on={settings.showTasksOnCalendar}
                        onChange={(next) => void setSetting('showTasksOnCalendar', next)} />
                    </Row>
                    <Row label={t('tasks.allDayReminderTime')}>
                      <TimePicker ariaLabel={t('tasks.allDayReminderTime')} value={settings.taskAllDayReminderTime}
                        onChange={(next) => { if (isTaskReminderTime(next)) void setSetting('taskAllDayReminderTime', next) }}
                        boxed align="right" />
                    </Row>
                  </section>
                </>
              )}
              {props.section === 'calendar' && (
                <div>
                  <MenuButton icon={CalendarDays} label={t('accounts.title')} opensPage onClick={props.onManageAccounts} />
                  <MenuButton icon={FileUp} label={t('ics.importMenu')} onClick={props.onImportIcs} />
                  {props.conflictCount ? (
                    <MenuButton icon={AlertTriangle} label={t('sync.conflictsMenuItem', { count: props.conflictCount })}
                      onClick={() => {
                        props.onOpenConflicts?.()
                        props.onClose()
                      }} />
                  ) : null}
                  <section className="mt-3 border-t border-hairline pt-3">
                    <h4 className="text-sm font-semibold">{t('settings.calendarView')}</h4>
                    <Row label={t('settings.lunar')}>
                      <Toggle on={settings.showLunar} onChange={(next) => void setSetting('showLunar', next)} />
                    </Row>
                    <Row label={t('settings.weekNumbers')}>
                      <Toggle on={settings.showWeekNumbers} onChange={(next) => void setSetting('showWeekNumbers', next)} />
                    </Row>
                    <Row label={t('settings.weekStart')}>
                      <div className="flex gap-1">
                        {WEEK_START_CHOICES.map((day) => (
                          <button
                            key={day}
                            type="button"
                            className={settings.firstDayOfWeek === day ? 'gc-btn-primary' : 'gc-btn'}
                            onClick={() => void setSetting('firstDayOfWeek', day)}
                          >
                            {t(`settings.weekStartDay.${day}`)}
                          </button>
                        ))}
                      </div>
                    </Row>
                    <Row label={t('settings.dayStartHour')}>
                      <NumberInput
                        value={settings.dayStartHour}
                        onChange={(v) =>
                          void setSetting('dayStartHour', Math.max(0, Math.min(23, Math.round(v))))
                        }
                        min={0}
                        max={23}
                        suffix="h"
                      />
                    </Row>
                    <Row label={t('settings.hourBlockSize')}>
                      <div className="flex gap-1">
                        {(['small', 'medium', 'large'] as const).map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            className={settings.hourBlockSize === opt ? 'gc-btn-primary' : 'gc-btn'}
                            onClick={() => void setSetting('hourBlockSize', opt)}
                          >
                            {t(`settings.hourBlockSize${opt[0].toUpperCase()}${opt.slice(1)}`)}
                          </button>
                        ))}
                      </div>
                    </Row>
                    <Row label={t('settings.dragSnap')}>
                      <div className="flex gap-1">
                        {SNAP_STEP_OPTIONS.map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            className={settings.dragSnapMinutes === opt ? 'gc-btn-primary' : 'gc-btn'}
                            onClick={() => void setSetting('dragSnapMinutes', opt)}
                          >
                            {opt === 60 ? t('settings.dragSnapHour') : t('settings.dragSnapMin', { count: opt })}
                          </button>
                        ))}
                      </div>
                    </Row>
                    <Row label={t('settings.timePickerStep')}>
                      <div className="flex gap-1">
                        {SNAP_STEP_OPTIONS.map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            className={settings.timePickerStepMinutes === opt ? 'gc-btn-primary' : 'gc-btn'}
                            onClick={() => void setSetting('timePickerStepMinutes', opt)}
                          >
                            {opt === 60 ? t('settings.dragSnapHour') : t('settings.dragSnapMin', { count: opt })}
                          </button>
                        ))}
                      </div>
                    </Row>
                    <div className="border-b border-hairline py-3">
                      <div className="mb-2 text-sm text-primary">{t('settings.defaultView')}</div>
                      <div className="flex flex-wrap gap-1">
                        {CALENDAR_VIEWS.map((view) => (
                          <button
                            key={view}
                            type="button"
                            aria-pressed={settings.defaultView === view}
                            className={settings.defaultView === view ? 'gc-btn-primary' : 'gc-btn'}
                            onClick={() => void setSetting('defaultView', view)}
                          >
                            {t(`settings.viewOption.${view}`)}
                          </button>
                        ))}
                      </div>
                    </div>
                  </section>
                  <section className="mt-3 border-t border-hairline pt-3">
                    <h4 className="text-sm font-semibold">{t('settings.eventDefaults')}</h4>
                    {/* Full width, and wrapping: six lengths do not fit beside a label. */}
                    <div className="border-b border-hairline py-3 last:border-b-0">
                      <div className="mb-2 text-sm text-primary">{t('settings.defaultEventLength')}</div>
                      <div className="flex flex-wrap gap-1">
                        {EVENT_LENGTH_OPTIONS.map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            aria-pressed={newEventMinutes(settings.defaultEventMinutes) === opt}
                            className={newEventMinutes(settings.defaultEventMinutes) === opt ? 'gc-btn-primary' : 'gc-btn'}
                            onClick={() => void setSetting('defaultEventMinutes', opt)}
                          >
                            {t(`settings.eventLengthOption.${opt}`)}
                          </button>
                        ))}
                      </div>
                    </div>
                    {/* Full width, like the timezone list: the labels are long. */}
                    <div className="border-b border-hairline py-3">
                      <div className="mb-2 text-sm text-primary">{t('reminders.settingsTimed')}</div>
                      <CustomSelect
                        value={settings.defaultReminderMinutes === null ? '' : String(settings.defaultReminderMinutes)}
                        onChange={(v) => void setSetting('defaultReminderMinutes', v === '' ? null : Number(v))}
                        variant="boxed"
                        options={[
                          { value: '', label: t('reminders.none') },
                          ...TIMED_REMINDER_PRESETS.map((m) => ({
                            value: String(m),
                            label: reminderLabel(t, { minutesBefore: m }, false, settings.timeFormat)
                          }))
                        ]}
                      />
                    </div>
                    <div className="border-b border-hairline py-3">
                      <div className="mb-2 text-sm text-primary">{t('reminders.settingsAllDay')}</div>
                      <CustomSelect
                        value={
                          settings.defaultAllDayReminderMinutes === null ? '' : String(settings.defaultAllDayReminderMinutes)
                        }
                        onChange={(v) => void setSetting('defaultAllDayReminderMinutes', v === '' ? null : Number(v))}
                        variant="boxed"
                        options={[
                          { value: '', label: t('reminders.none') },
                          ...ALL_DAY_REMINDER_PRESETS.map((m) => ({
                            value: String(m),
                            label: reminderLabel(t, { minutesBefore: m }, true, settings.timeFormat)
                          }))
                        ]}
                      />
                    </div>
                    <div className="py-3">
                      <div className="mb-2 text-sm text-primary">{t('settings.defaultTimeZone')}</div>
                      <CustomSelect value={settings.defaultTimeZone}
                        onChange={(zone) => void setSetting('defaultTimeZone', zone)}
                        searchable variant="boxed"
                        options={[
                          { value: '', label: t('settings.systemTimeZone') },
                          { value: 'UTC', label: zoneLabel('UTC') },
                          ...(settings.defaultTimeZone && settings.defaultTimeZone !== 'UTC' &&
                            !TIME_ZONE_NAMES.includes(settings.defaultTimeZone)
                            ? [{ value: settings.defaultTimeZone, label: zoneLabel(settings.defaultTimeZone) }] : []),
                          ...zoneOptions()
                        ]}
                      />
                    </div>
                    <Row label={t('settings.suggestionShowCalendarName')}>
                      <Toggle
                        on={settings.suggestionShowCalendarName}
                        onChange={(next) => void setSetting('suggestionShowCalendarName', next)}
                      />
                    </Row>
                  </section>
                </div>
              )}
              {props.section === 'backup' && (
                <div>
                  <Row label={t('settings.autoBackup')}>
                    <Toggle on={settings.autoBackup} onChange={(next) => void setSetting('autoBackup', next)} />
                  </Row>
                  <MenuButton icon={HardDriveDownload} label={t('settings.backup')} onClick={async () => {
                    const result = await window.imokecal?.app?.backupDatabase?.()
                    if (!result) return
                    if (result.success) {
                      toast.success(t('settings.backupDone'), { description: result.filePath })
                    } else if (result.message && result.message !== 'cancelled') {
                      toast.error(t('settings.backupFailed'), { description: result.message })
                    }
                  }} />
                  <RestoreBackupRow onRestore={props.onRestoreBackup} />
                </div>
              )}
              {props.section === 'copyright' && (
                <section className="space-y-3 py-3 text-sm">
                  <div>
                    <h4 className="font-semibold">iMoke Calendar</h4>
                    <p className="font-mono text-xs text-muted">v{props.appVersion} ({props.platform})</p>
                  </div>
                  <p>{t('settings.projectDescription')}</p>
                  <div className="flex flex-col items-start gap-2">
                    {[
                      { href: PROJECT_WEBSITE, label: t('settings.projectHomepage') },
                      { href: `https://github.com/${REPOSITORY}`, label: t('settings.projectRepository') }
                    ].map(({ href, label }) => (
                      <a key={href} href={href} target="_blank" rel="noreferrer"
                        className="inline-flex items-center gap-1.5 text-accent underline underline-offset-2">
                        {label}
                        <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
                      </a>
                    ))}
                  </div>
                  <p className="text-muted">{t('settings.fontCredit')}</p>
                  <details className="border-t border-hairline pt-3">
                    <summary className="cursor-pointer">MIT License</summary>
                    <pre className="mt-2 whitespace-pre-wrap text-xs text-muted">{licenseText}</pre>
                  </details>
                </section>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default SettingsPanel
