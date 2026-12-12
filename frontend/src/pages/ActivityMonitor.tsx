import { useState } from 'react'
import './ActivityMonitor.css'
import type { ActiveTask } from '../services/taskService'
import { downloadBundle } from '../services/deploymentService'
import type { ActiveTasksState, FinishedTask, Transport } from '../hooks/useActiveTasks'
import { useNow } from '../hooks/useNow'
import { isFailed, isQueued, isRunning, taskInfo, TASK_KIND_LABEL, type TaskKind } from '../utils/tasks'
import { formatDateTime, formatDuration, formatLoss, formatRelative } from '../utils/format'
import type { Navigate } from '../types/navigation'
import Icon, { type IconName } from '../components/ui/Icon'
import { TaskStatusBadge } from '../components/ui/StatusBadge'
import { Alert, EmptyState, PageHeader, Stat } from '../components/ui/ui'
import TaskProgress from '../components/TaskProgress'

const KIND_ICON: Record<TaskKind, IconName> = {
  train: 'training',
  train_evaluation: 'evaluation',
  deployment: 'package',
}

interface Props {
  activity: ActiveTasksState
  paused: boolean
  onTogglePause: () => void
  onSelectExperiment: (id: number) => void
  onNavigate: Navigate
}

export default function ActivityMonitor({ activity, paused, onTogglePause, onSelectExperiment, onNavigate }: Props) {
  const { tasks, finished, loaded, error, lastUpdated, transport, refresh, dismissFinished } = activity
  const [refreshing, setRefreshing] = useState(false)

  // Newest first; running before queued.
  const byNewest = (a: ActiveTask, b: ActiveTask) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  const running = tasks.filter(isRunning).sort(byNewest)
  const queued = tasks.filter(isQueued).sort(byNewest)
  const failed = tasks.filter(isFailed).sort(byNewest)
  const active = [...running, ...queued]

  async function handleRefresh() {
    setRefreshing(true)
    try {
      await refresh()
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <div className="page">
      <PageHeader
        eyebrow="Monitor"
        icon="activity"
        title="Activity Monitor"
        summary="Training, evaluation and packaging jobs update here the moment the worker reports progress."
        actions={
          <>
            <LiveIndicator transport={transport} lastUpdated={lastUpdated} hasError={!!error} />
            <button type="button" className="btn btn--secondary btn--sm" onClick={onTogglePause}>
              <Icon name={paused ? 'play' : 'pause'} size={13} />
              {paused ? 'Resume' : 'Pause'}
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={handleRefresh}
              disabled={refreshing}
              title="Refresh now"
              aria-label="Refresh now"
            >
              <Icon name="refresh" size={15} className={refreshing ? 'spin' : undefined} />
            </button>
          </>
        }
      />

      {error && (
        <div style={{ marginBottom: 20 }}>
          <Alert tone="warn" title="Connection problem">
            {error} Showing the last known state. We'll keep retrying.
          </Alert>
        </div>
      )}

      <div className="stat-grid">
        <Stat icon="training" label="Running" value={loaded ? running.length : '–'} />
        <Stat icon="clock" label="Queued" value={loaded ? queued.length : '–'} hint={queued.length ? 'Waiting for a free worker' : undefined} />
        <Stat icon="alert" label="Failed (24h)" value={loaded ? failed.length : '–'} />
        <Stat icon="check" label="Finished this session" value={finished.length} />
      </div>

      <section className="section">
        <div className="section-head">
          <h2 className="section-title">
            Running & queued <span className="count">{active.length}</span>
          </h2>
        </div>
        {!loaded ? (
          <div className="job-grid">
            <div className="skeleton" style={{ height: 210 }} />
            <div className="skeleton" style={{ height: 210 }} />
          </div>
        ) : active.length === 0 ? (
          <EmptyState
            icon="activity"
            title="No jobs running"
            text="Start a training run, an evaluation or a bundle build and its progress will show up here live."
            actions={
              <>
                <button type="button" className="btn btn--primary" onClick={() => onNavigate('training')}>
                  <Icon name="plus" size={15} /> New training
                </button>
                <button type="button" className="btn btn--secondary" onClick={() => onNavigate('evaluation')}>
                  Evaluate a model
                </button>
              </>
            }
          />
        ) : (
          <div className="job-grid">
            {active.map(t => (
              <JobCard key={t.task_id} task={t} onOpen={onSelectExperiment} />
            ))}
          </div>
        )}
      </section>

      {finished.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h2 className="section-title">
              Finished this session <span className="count">{finished.length}</span>
            </h2>
            <button type="button" className="btn btn--ghost btn--sm" onClick={dismissFinished}>Clear</button>
          </div>
          <FinishedList items={finished} onOpen={onSelectExperiment} />
        </section>
      )}

      {failed.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h2 className="section-title">
              Failed in the last 24 hours <span className="count">{failed.length}</span>
            </h2>
          </div>
          <div className="job-grid">
            {failed.map(t => (
              <JobCard key={t.task_id} task={t} onOpen={onSelectExperiment} />
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

function LiveIndicator({ transport, lastUpdated, hasError }: { transport: Transport; lastUpdated: number | null; hasError: boolean }) {
  const now = useNow(1000)
  if (transport === 'paused') {
    return (
      <span className="badge badge--warn">
        <span className="badge__dot" /> Paused
      </span>
    )
  }
  if (transport === 'stream') {
    return (
      <span className="badge badge--ok badge--live" title="Connected: the server pushes changes the moment they happen">
        <span className="badge__dot" /> Live
        <span className="live-updated">· streaming</span>
      </span>
    )
  }
  if (transport === 'connecting') {
    return (
      <span className="badge badge--info badge--live" title="Opening a live connection to the server">
        <span className="badge__dot" /> Connecting…
      </span>
    )
  }
  // Polling fallback: the live stream is unavailable, so refresh on a timer.
  return (
    <span
      className={`badge ${hasError ? 'badge--err' : 'badge--warn'} badge--live`}
      title="The live connection is unavailable; checking for updates every few seconds and retrying the connection"
    >
      <span className="badge__dot" />
      {hasError ? 'Reconnecting' : 'Polling'}
      {lastUpdated !== null && <span className="live-updated">· updated {formatRelative(new Date(lastUpdated), now)}</span>}
    </span>
  )
}

function JobCard({ task, onOpen }: { task: ActiveTask; onOpen: (runId: number) => void }) {
  const info = taskInfo(task)
  const failed = task.state === 'FAILURE'
  const isNewBest =
    info.valLoss !== undefined && info.bestValLoss !== undefined && info.epoch !== undefined && info.epoch > 1 &&
    Math.abs(info.valLoss - info.bestValLoss) < 1e-9

  return (
    <article className={`job-card${failed ? ' job-card--failed' : ''}`}>
      <header className="job-card__head">
        <span className={`job-kind job-kind--${task.task_type}`}>
          <Icon name={KIND_ICON[task.task_type]} size={16} />
        </span>
        <div className="job-card__title">
          <button type="button" className="job-card__name" onClick={() => onOpen(task.run_id)} title="Open experiment">
            {task.experiment_name}
          </button>
          <span className="job-card__meta">
            {TASK_KIND_LABEL[task.task_type]} · <span title="Experiment created">{formatDateTime(task.created_at)}</span>
          </span>
        </div>
        <TaskStatusBadge state={task.state} />
      </header>

      {!failed && <TaskProgress task={task} />}

      {failed && (
        <pre className="job-card__error">{info.error ?? 'The job failed without an error message.'}</pre>
      )}

      {!failed && task.task_type === 'train' && task.state !== 'PENDING' && (
        <dl className="metric-grid">
          <Metric label="Train loss" value={formatLoss(info.trainLoss)} />
          <Metric
            label="Val loss"
            value={formatLoss(info.valLoss)}
            extra={isNewBest ? <span className="metric__flag">best</span> : undefined}
          />
          <Metric label="Best val loss" value={formatLoss(info.bestValLoss)} />
          <Metric
            label="Patience"
            value={info.patience !== undefined && info.totalPatience !== undefined ? `${info.patience} / ${info.totalPatience}` : '—'}
            extra={
              info.patience !== undefined && info.totalPatience ? (
                <span className="patience-meter">
                  <span
                    style={{ width: `${(info.patience / info.totalPatience) * 100}%` }}
                    className={info.patience / info.totalPatience >= 0.7 ? 'is-high' : undefined}
                  />
                </span>
              ) : undefined
            }
          />
          <Metric label="Elapsed" value={info.elapsed !== undefined ? formatDuration(info.elapsed) : '—'} />
          <Metric label="ETA" value={info.eta !== undefined ? formatDuration(info.eta) : '—'} />
        </dl>
      )}

      {!failed && task.task_type === 'train_evaluation' && task.state !== 'PENDING' && (
        <dl className="metric-grid">
          <Metric label="Batches" value={info.batch !== undefined && info.totalBatches !== undefined ? `${info.batch} / ${info.totalBatches}` : '—'} />
          <Metric label="Elapsed" value={info.elapsed !== undefined ? formatDuration(info.elapsed) : '—'} />
          <Metric label="ETA" value={info.eta !== undefined ? formatDuration(info.eta) : '—'} />
        </dl>
      )}
    </article>
  )
}

function Metric({ label, value, extra }: { label: string; value: string; extra?: React.ReactNode }) {
  return (
    <div className="metric">
      <dt>{label}</dt>
      <dd className="num">
        {value}
        {extra}
      </dd>
    </div>
  )
}

function FinishedList({ items, onOpen }: { items: FinishedTask[]; onOpen: (runId: number) => void }) {
  const now = useNow(10_000)
  const [downloading, setDownloading] = useState<string | null>(null)

  async function handleDownload(item: FinishedTask) {
    setDownloading(item.task.task_id)
    try {
      await downloadBundle(item.task.run_id)
    } catch (err) {
      console.error('Download failed', err)
    } finally {
      setDownloading(null)
    }
  }

  return (
    <div className="card finished-list">
      {items.map(item => (
        <div key={item.task.task_id} className="finished-row">
          <span className="finished-row__icon"><Icon name="check" size={16} /></span>
          <div className="finished-row__main">
            <span className="finished-row__name">{item.task.experiment_name}</span>
            <span className="finished-row__meta">
              {TASK_KIND_LABEL[item.task.task_type]} finished {formatRelative(new Date(item.finishedAt), now)}
            </span>
          </div>
          {item.task.task_type === 'deployment' ? (
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => handleDownload(item)}
              disabled={downloading === item.task.task_id}
            >
              <Icon name="download" size={13} />
              {downloading === item.task.task_id ? 'Preparing…' : 'Download bundle'}
            </button>
          ) : (
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => onOpen(item.task.run_id)}>
              View results <Icon name="arrow-right" size={13} />
            </button>
          )}
        </div>
      ))}
    </div>
  )
}
