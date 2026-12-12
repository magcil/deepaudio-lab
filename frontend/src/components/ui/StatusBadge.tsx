import type { ActiveTask } from '../../services/taskService'

type Tone = 'ok' | 'warn' | 'err' | 'info' | 'violet' | 'accent' | 'outline'

const RUN_STATUS: Record<string, { tone: Tone; label: string; live?: boolean }> = {
  Pending: { tone: 'warn', label: 'Queued' },
  'In Progress': { tone: 'info', label: 'Training', live: true },
  Failed: { tone: 'err', label: 'Failed' },
  Successful: { tone: 'ok', label: 'Trained' },
}

const TASK_STATUS: Record<ActiveTask['state'], { tone: Tone; label: string; live?: boolean }> = {
  PENDING: { tone: 'warn', label: 'Queued' },
  STARTED: { tone: 'info', label: 'Running', live: true },
  PROGRESS: { tone: 'info', label: 'Running', live: true },
  SUCCESS: { tone: 'ok', label: 'Completed' },
  FAILURE: { tone: 'err', label: 'Failed' },
  REVOKED: { tone: 'outline', label: 'Cancelled' },
}

export function Badge({ tone, live, children }: { tone: Tone; live?: boolean; children: React.ReactNode }) {
  return (
    <span className={`badge badge--${tone}${live ? ' badge--live' : ''}`}>
      <span className="badge__dot" />
      {children}
    </span>
  )
}

/** Badge for a run's persisted `training_status`. */
export function RunStatusBadge({ status }: { status: string }) {
  const cfg = RUN_STATUS[status] ?? { tone: 'outline' as Tone, label: status }
  return <Badge tone={cfg.tone} live={cfg.live}>{cfg.label}</Badge>
}

/** Badge for a live Celery task state. */
export function TaskStatusBadge({ state }: { state: ActiveTask['state'] }) {
  const cfg = TASK_STATUS[state] ?? { tone: 'outline' as Tone, label: state }
  return <Badge tone={cfg.tone} live={cfg.live}>{cfg.label}</Badge>
}
