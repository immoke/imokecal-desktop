import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  CalDavTask, CalDavTaskList, CalDavTaskListChange, CreateTaskInput, TaskServer, TaskServerInput, UpdateTaskInput
} from '@shared/task-model'

interface Snapshot {
  lists: CalDavTaskList[]
  error?: string
}

export function useTaskWorkspace(enabled: boolean, loadAll = false) {
  const api = window.xrncal?.tasks
  const [sources, setSources] = useState<TaskServer[]>([])
  const [serversReady, setServersReady] = useState(false)
  const [serverError, setServerError] = useState('')
  const [selectedServer, setServer] = useState('')
  const [selectedListId, selectList] = useState('')
  const [snapshots, setSnapshots] = useState<Record<string, Snapshot>>({})
  const [syncing, setSyncing] = useState(false)
  const [saving, setSaving] = useState(false)
  const pending = useRef(false)
  const account = sources.find((item) => item.id === selectedServer) ?? sources[0]
  const id = account?.id
  const snapshot = id ? snapshots[id] : undefined
  const lists = snapshot?.lists ?? []
  const selectedList = lists.find((list) => list.id === selectedListId)

  const selectServer = useCallback((id: string) => {
    setServer(id)
    selectList('')
  }, [])

  useEffect(() => {
    if (!enabled || !api) return
    let live = true
    api.servers().then((servers) => {
      if (live) setSources(servers)
    }).catch((error: unknown) => {
      if (live) setServerError(error instanceof Error ? error.message : String(error))
    }).finally(() => {
      if (live) setServersReady(true)
    })
    return () => { live = false }
  }, [api, enabled])

  const readServers = useCallback(async (ids: string[]) => {
    if (!api) return
    await Promise.all(ids.map(async (accountId) => {
      try {
        const lists = await api.list(accountId)
        setSnapshots((current) => ({ ...current, [accountId]: { lists } }))
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        setSnapshots((current) => ({
          ...current, [accountId]: { lists: current[accountId]?.lists ?? [], error: message }
        }))
      }
    }))
  }, [api])

  const sync = useCallback(async (sourceId?: string, select = true) => {
    if (!api || pending.current) return
    const ids = sourceId ? sources.filter((source) => source.id === sourceId).map((source) => source.id)
      : sources.map((source) => source.id)
    if (ids.length === 0) return
    pending.current = true
    if (sourceId && select && sourceId !== id) selectServer(sourceId)
    setSyncing(true)
    try {
      await readServers(ids)
    } finally {
      pending.current = false
      setSyncing(false)
    }
  }, [api, id, readServers, selectServer, sources])

  // Opening a task workspace loads the selected account. The toolbar can
  // then refresh one account or all connected CalDAV accounts on demand.
  useEffect(() => {
    const needsLoad = loadAll ? sources.some((source) => !snapshots[source.id]) : Boolean(id && !snapshot)
    if (!enabled || !needsLoad || syncing || saving) return
    let live = true
    queueMicrotask(() => { if (live) void sync(loadAll ? undefined : id, false) })
    return () => { live = false }
  }, [enabled, id, loadAll, saving, snapshot, snapshots, sources, sync, syncing])

  async function changeList(change: CalDavTaskListChange) {
    if (!id || !api || pending.current) throw new Error('Task server is busy')
    pending.current = true
    setSaving(true)
    try {
      await api.changeList(id, change)
      await readServers([id])
    } finally {
      pending.current = false
      setSaving(false)
    }
  }

  async function createTask(input: CreateTaskInput, accountId = id): Promise<CalDavTask> {
    if (!accountId || !api || pending.current) throw new Error('Task server is busy')
    pending.current = true
    setSaving(true)
    try {
      const task = await api.create(accountId, input)
      setSnapshots((current) => {
        const active = current[accountId]
        if (!active) return current
        const lists = active.lists.map((list) => list.id === input.listId
          ? { ...list, tasks: [...list.tasks.filter((entry) => entry.id !== task.id), task] }
          : list)
        return { ...current, [accountId]: { ...active, lists } }
      })
      return task
    } finally {
      pending.current = false
      setSaving(false)
    }
  }

  async function changeTask(taskId: string, details: UpdateTaskInput | boolean | 'delete', accountId = id) {
    if (!accountId || !api || pending.current) throw new Error('Task server is busy')
    pending.current = true
    setSaving(true)
    try {
      const result = details === 'delete' ? await api.delete(accountId, taskId) : typeof details === 'boolean'
        ? await api.setCompleted(accountId, taskId, details)
        : await api.update(accountId, taskId, details)
      const status = typeof result === 'string' ? result : result.status
      if (status !== 'saved' && status !== 'deleted') return status
      const saved = typeof result !== 'string' && result.status === 'saved' ? result.task : null
      setSnapshots((current) => {
        const active = current[accountId]
        if (!active) return current
        const lists = active.lists.map((list) => {
          const index = list.tasks.findIndex((item) => item.id === taskId)
          if (saved?.listId === list.id) {
            const tasks = [...list.tasks]
            if (index < 0) tasks.push(saved)
            else tasks[index] = saved
            return { ...list, tasks }
          }
          return index < 0 ? list : { ...list, tasks: list.tasks.filter((item) => item.id !== taskId) }
        })
        return { ...current, [accountId]: { lists } }
      })
      return status
    } finally {
      pending.current = false
      setSaving(false)
    }
  }

  async function connectServer(save: () => Promise<TaskServer>) {
    if (!api || pending.current) throw new Error('Task server is busy')
    pending.current = true
    setSaving(true)
    try {
      const saved = await save()
      setSources((current) => current.some((item) => item.id === saved.id)
        ? current.map((item) => item.id === saved.id ? saved : item) : [...current, saved])
      setSnapshots((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== saved.id)))
      selectServer(saved.id)
    } finally {
      pending.current = false
      setSaving(false)
    }
  }

  async function saveServer(input: TaskServerInput) {
    if (!api) throw new Error('Task server is unavailable')
    await connectServer(() => api.saveServer(input))
  }

  async function reuseServer(sourceId: string) {
    const connections = window.xrncal?.connections
    if (!api || !connections) throw new Error('Task server is unavailable')
    await connectServer(async () => {
      const id = await connections.reuse('tasks', sourceId)
      const saved = (await api.servers()).find((server) => server.id === id)
      if (!saved) throw new Error('Task server is unavailable')
      return saved
    })
  }

  async function removeServer(id: string) {
    if (!api || pending.current) throw new Error('Task server is busy')
    pending.current = true
    setSaving(true)
    try {
      await api.removeServer(id)
      setSources((current) => current.filter((item) => item.id !== id))
      setSnapshots((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== id)))
      if (account?.id === id) selectServer('')
    } finally {
      pending.current = false
      setSaving(false)
    }
  }

  return {
    sources, account, lists, snapshots, selectedList, selectList, selectServer, sync, changeList, createTask, changeTask,
    saveServer, reuseServer, removeServer, serversReady, serverError,
    busy: syncing || saving, syncing, saving, loading: Boolean(id && !snapshot && api), error: snapshot?.error
  }
}

export type TaskWorkspace = ReturnType<typeof useTaskWorkspace>
