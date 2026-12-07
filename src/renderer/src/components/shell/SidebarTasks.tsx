import type { ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronRight, Plus, RefreshCw, Server } from 'lucide-react'
import type { useTaskWorkspace } from '../../hooks/use-task-workspace'
import { SidebarTaskAgenda } from './SidebarTaskAgenda'
import { SidebarTaskLists } from './SidebarTaskLists'

interface Props extends Pick<ComponentProps<typeof SidebarTaskAgenda>, 'sources' | 'tab' | 'onTabChange' | 'error' | 'onToggle' | 'entries'> {
  collapsed: boolean
  onToggleSection: () => void
  workspace: ReturnType<typeof useTaskWorkspace>
  canCreate: boolean
  onCreate: () => void
  onSync: () => void
  onOpenServers: () => void
}

export function SidebarTasks({ workspace, collapsed, onToggleSection, canCreate, onCreate, onSync, onOpenServers, ...agenda }: Props) {
  const { t } = useTranslation()
  const hasSources = workspace.sources.length > 0

  return (
    <section aria-label={t('tasks.title')} className="shrink-0">
      <div className="flex items-center gap-1 px-1.5">
        <button type="button" aria-expanded={!collapsed} onClick={onToggleSection}
          className="flex min-h-6 flex-1 cursor-pointer items-center gap-1.5 text-left text-xs font-medium text-secondary hover:text-primary">
          {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          {t('tasks.title')}
        </button>
        {hasSources && (
          <>
            <button type="button" className="gc-icon-btn" aria-label={t('tasks.refreshOnCalendar')}
              title={t('tasks.refreshOnCalendar')} disabled={workspace.busy} onClick={onSync}>
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
            <button type="button" className="gc-icon-btn" aria-label={t('tasks.createTask')}
              title={t('tasks.createTask')} disabled={!canCreate || workspace.busy} onClick={onCreate}>
              <Plus className="h-4 w-4" />
            </button>
          </>
        )}
        <button type="button" className="gc-icon-btn" aria-label={t('tasks.servers')} title={t('tasks.servers')}
          onClick={onOpenServers}>
          <Server className="h-3.5 w-3.5" />
        </button>
      </div>
      {!collapsed && (hasSources ? (
        <SidebarTaskAgenda {...agenda} busy={workspace.busy} loading={workspace.loading}
          categories={<SidebarTaskLists workspace={workspace} onSelectCategory={() => agenda.onTabChange('pending')} />}
          error={agenda.error || workspace.error} />
      ) : workspace.serversReady && (
        <button type="button" className="gc-btn mt-1" onClick={onOpenServers}>
          {t('tasks.addAccount')}
        </button>
      ))}
    </section>
  )
}
