import './TaskProgress.css'
import type { ActiveTask } from '../services/taskService'
import { taskInfo, taskStepLabel } from '../utils/tasks'
import { ProgressBar } from './ui/ui'

/** Step label + percentage + bar for a live task. Shared by monitor, overview and detail pages. */
export default function TaskProgress({ task, compact = false }: { task: ActiveTask; compact?: boolean }) {
  const info = taskInfo(task)
  const pct = info.progress ?? 0
  const waiting = task.state === 'PENDING' || (task.state === 'STARTED' && info.progress === undefined)
  const failed = task.state === 'FAILURE'

  return (
    <div className={`task-progress${compact ? ' task-progress--compact' : ''}`}>
      <div className="task-progress__row">
        <span className="task-progress__step">{taskStepLabel(task)}</span>
        {!waiting && <span className="task-progress__pct num">{pct.toFixed(pct >= 10 ? 0 : 1)}%</span>}
      </div>
      <ProgressBar value={pct} indeterminate={waiting} tone={failed ? 'err' : undefined} label={`${task.experiment_name} progress`} />
    </div>
  )
}
