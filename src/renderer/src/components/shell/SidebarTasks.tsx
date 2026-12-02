import type { ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, RefreshCw, Server } from 'lucide-react'
import type { useTaskWorkspace } from '../../hooks/use-task-workspace'
import ConnectionReuseBar from '../ConnectionReuseBar'
import { SidebarTaskAgenda } from './SidebarTaskAgenda'
import { SidebarTaskLists } from './SidebarTaskLists'

interface Props extends Pick<ComponentProps<typeof SidebarTaskAgenda>, 'sources' | 'tab' | 'onTabChange' | 'error' | 'onToggle' | 'entries'> {
  workspace: ReturnType<typeof useTaskWorkspace>
  canCreate: boolean
  allowReuse: boolean
  connectionRefreshKey: string
  onCreate: () => void
  onSync: () => void
  onOpenServers: () => void
}

export function SidebarTasks({ workspace, canCreate, allowReuse, connectionRefreshKey, onCreate, onSync, onOpenServers, ...agenda }: Props) {
  const { t } = useTranslation()
  const hasSources = workspace.sources.length > 0

  return (
    <section aria-label={t('tasks.title')} className="shrink-0 border-t border-hairline pt-2">
      <div className="flex items-center gap-1 px-1.5">
        <h2 className="mr-auto text-[11px] font-medium text-muted">{t('tasks.title')}</h2>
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
      {allowReuse && workspace.serversReady && (
        <ConnectionReuseBar target="tasks" compact refreshKey={connectionRefreshKey} onReuse={workspace.reuseServer} />
      )}
      {hasSources ? (
        <SidebarTaskAgenda {...agenda} busy={workspace.busy} loading={workspace.loading}
          categories={<SidebarTaskLists workspace={workspace} onSelectCategory={() => agenda.onTabChange('pending')} />}
          error={agenda.error || workspace.error} />
      ) : workspace.serversReady && (
        <button type="button" className="gc-btn mt-1" onClick={onOpenServers}>
          {t('tasks.addAccount')}
        </button>
      )}
    </section>
  )
}
