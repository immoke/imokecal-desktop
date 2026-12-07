import { DateTime } from 'luxon'
import type { CalDavTask } from '@shared/task-model'

export function taskReminderTimes(
  task: Pick<CalDavTask, 'dueDate' | 'dueTime' | 'reminderMinutes'>,
  allDayTime: string,
  zone = 'local'
) {
  if (!task.dueDate) return null
  const anchor = DateTime.fromISO(task.dueDate + 'T' + (task.dueTime ?? allDayTime), { zone })
  if (!anchor.isValid) return null
  const offsets = new Set(task.reminderMinutes)
  if (!task.dueTime) offsets.add(0)
  return { anchor, times: [...offsets].map((minutes) => anchor.minus({ minutes }).toMillis()) }
}
