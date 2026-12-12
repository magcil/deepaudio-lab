import type { ActiveTask } from '../services/taskService'

export const ACTIVE_STATES = new Set<ActiveTask['state']>(['PENDING', 'STARTED', 'PROGRESS'])

export const isActive = (t: ActiveTask) => ACTIVE_STATES.has(t.state)
export const isRunning = (t: ActiveTask) => t.state === 'STARTED' || t.state === 'PROGRESS'
export const isQueued = (t: ActiveTask) => t.state === 'PENDING'
export const isFailed = (t: ActiveTask) => t.state === 'FAILURE'

export type TaskKind = ActiveTask['task_type']

export const TASK_KIND_LABEL: Record<TaskKind, string> = {
  train: 'Training',
  train_evaluation: 'Evaluation',
  deployment: 'Packaging',
}

/** Typed accessors over the free-form Celery `info` payload. */
export function taskInfo(task: ActiveTask) {
  const info = (task.info ?? {}) as Record<string, unknown>
  const num = (k: string) => (typeof info[k] === 'number' ? (info[k] as number) : undefined)
  const str = (k: string) => (typeof info[k] === 'string' ? (info[k] as string) : undefined)
  return {
    progress: num('progress'),
    epoch: num('epoch'),
    totalEpochs: num('total_epochs'),
    trainLoss: num('train_loss'),
    valLoss: num('val_loss'),
    bestValLoss: num('best_val_loss'),
    patience: num('current_patience'),
    totalPatience: num('total_patience'),
    elapsed: num('elapsed_seconds'),
    eta: num('eta_seconds'),
    batch: num('current_batch'),
    totalBatches: num('total_batches'),
    step: str('step'),
    error: str('error'),
  }
}

/** One-line description of where a task currently is, e.g. "Epoch 12 / 80". */
export function taskStepLabel(task: ActiveTask): string {
  const i = taskInfo(task)
  if (task.state === 'PENDING') return 'Waiting for a worker'
  if (task.state === 'FAILURE') return 'Failed'
  if (task.task_type === 'deployment') return i.step ?? 'Starting'
  if (task.task_type === 'train' && i.epoch !== undefined && i.totalEpochs !== undefined)
    return `Epoch ${i.epoch} / ${i.totalEpochs}`
  if (task.task_type === 'train_evaluation' && i.batch !== undefined && i.totalBatches !== undefined)
    return `Batch ${i.batch} / ${i.totalBatches}`
  return 'Starting'
}

/** Stable string that changes whenever the set of tasks or their progress changes. */
export function tasksSignature(tasks: ActiveTask[]): string {
  return tasks
    .map(t => `${t.task_id}:${t.state}:${taskInfo(t).epoch ?? ''}`)
    .sort()
    .join('|')
}
