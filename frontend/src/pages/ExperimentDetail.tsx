import { useEffect, useState } from 'react'
import './ExperimentDetail.css'
import { getRunById, deleteRun, type RunDetail, type ExpParams } from '../services/runService'
import { downloadBundle } from '../services/deploymentService'
import type { ActiveTask } from '../services/taskService'
import { ApiError, errorDetail } from '../api/client'
import { isActive, taskInfo, TASK_KIND_LABEL } from '../utils/tasks'
import { formatDateTime, formatDuration, formatLoss, formatPercent } from '../utils/format'
import { backboneLabel, poolingLabel } from '../utils/models'
import type { Navigate } from '../types/navigation'
import Icon from '../components/ui/Icon'
import { Badge, RunStatusBadge, TaskStatusBadge } from '../components/ui/StatusBadge'
import { Alert, EmptyState, Stat } from '../components/ui/ui'
import LossCharts from '../components/LossCharts'
import ClassificationReport from '../components/ClassificationReport'
import TaskProgress from '../components/TaskProgress'

interface Props {
  id: number
  tasks: ActiveTask[]
  onBack: () => void
  onNavigate: Navigate
}

export default function ExperimentDetail({ id, tasks, onBack, onNavigate }: Props) {
  const [run, setRun] = useState<RunDetail | null>(null)
  const [notFound, setNotFound] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [downloading, setDownloading] = useState(false)

  // Refetch on every progress tick of a live job on this run (new epoch,
  // state change, completion) so loss curves and results appear live.
  const liveTask = tasks.find(t => t.run_id === id && isActive(t))
  const liveKey = liveTask ? `${liveTask.task_id}:${liveTask.state}:${taskInfo(liveTask).epoch ?? ''}` : 'idle'

  useEffect(() => {
    getRunById(id)
      .then(data => {
        setRun(data)
        setLoadError(null)
      })
      .catch(err => {
        if (err instanceof ApiError && err.status === 404) setNotFound(true)
        else setLoadError(errorDetail(err, 'Could not load this experiment.'))
      })
  }, [id, liveKey])

  async function handleDelete() {
    setDeleting(true)
    try {
      await deleteRun(id)
      onBack()
    } catch (err) {
      setActionError(errorDetail(err, 'Could not delete the experiment.'))
      setDeleting(false)
      setConfirming(false)
    }
  }

  async function handleDownload() {
    setDownloading(true)
    try {
      await downloadBundle(id)
    } catch (err) {
      setActionError(errorDetail(err, 'Could not prepare the bundle download.'))
    } finally {
      setDownloading(false)
    }
  }

  const backLink = (
    <button type="button" className="back-link" onClick={onBack}>
      <Icon name="arrow-left" size={14} /> Overview
    </button>
  )

  if (notFound) {
    return (
      <div className="page">
        {backLink}
        <EmptyState
          icon="search"
          title="Experiment not found"
          text="It may have been deleted, or you don't have access to it."
          actions={<button type="button" className="btn btn--secondary" onClick={onBack}>Back to overview</button>}
        />
      </div>
    )
  }

  if (!run) {
    return (
      <div className="page">
        {backLink}
        {loadError ? (
          <Alert tone="err">{loadError}</Alert>
        ) : (
          <>
            <div className="skeleton" style={{ height: 70, marginBottom: 20 }} />
            <div className="skeleton" style={{ height: 320 }} />
          </>
        )}
      </div>
    )
  }

  const metrics = summarise(run)
  const p = run.exp_params
  const canEvaluate = run.training_status === 'Successful'

  return (
    <div className="page">
      {backLink}

      <header className="page-header detail-header">
        <div>
          <p className="page-header__eyebrow"><Icon name="layers" size={14} /> Experiment</p>
          <h1 className="page-header__title">{run.name}</h1>
          <div className="detail-header__meta">
            <RunStatusBadge status={run.training_status} />
            {run.has_evaluation && <Badge tone="violet">Evaluated</Badge>}
            {run.deploy_name && <Badge tone="accent">Bundle · {run.deploy_name}</Badge>}
            <span className="faint">Created {formatDateTime(run.created_at)}</span>
          </div>
          {run.description && <p className="page-header__summary">{run.description}</p>}
        </div>
        <div className="page-header__actions">
          {canEvaluate && !run.has_evaluation && (
            <button type="button" className="btn btn--secondary" onClick={() => onNavigate('evaluation')}>
              <Icon name="evaluation" size={15} /> Evaluate
            </button>
          )}
          {canEvaluate && !run.deploy_artifact_key && (
            <button type="button" className="btn btn--secondary" onClick={() => onNavigate('deployment')}>
              <Icon name="package" size={15} /> Create bundle
            </button>
          )}
          {run.deploy_artifact_key && (
            <button type="button" className="btn btn--secondary" onClick={handleDownload} disabled={downloading}>
              <Icon name="download" size={15} /> {downloading ? 'Preparing…' : 'Download bundle'}
            </button>
          )}
          {confirming ? (
            <span className="confirm-inline">
              Delete this experiment?
              <button type="button" className="btn btn--danger btn--sm" onClick={handleDelete} disabled={deleting}>
                {deleting ? 'Deleting…' : 'Delete'}
              </button>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setConfirming(false)} disabled={deleting}>
                Cancel
              </button>
            </span>
          ) : (
            <button type="button" className="icon-btn icon-btn--danger" onClick={() => setConfirming(true)} title="Delete experiment" aria-label="Delete experiment">
              <Icon name="trash" size={16} />
            </button>
          )}
        </div>
      </header>

      {actionError && (
        <div style={{ marginBottom: 20 }}>
          <Alert tone="err" onDismiss={() => setActionError(null)}>{actionError}</Alert>
        </div>
      )}

      {liveTask && <LivePanel task={liveTask} />}

      <div className="stat-grid">
        <Stat
          label="Best val loss"
          value={formatLoss(metrics.bestVal?.loss)}
          hint={metrics.bestVal ? `at epoch ${metrics.bestVal.epoch}` : 'No validation data yet'}
        />
        <Stat label={liveTask?.task_type === 'train' ? 'Latest train loss' : 'Final train loss'} value={formatLoss(metrics.lastTrain)} />
        <Stat
          label="Epochs"
          value={metrics.epochs || '–'}
          hint={p ? `of ${p.epochs} max · patience ${p.patience}` : undefined}
        />
        <Stat
          label="Accuracy"
          value={formatPercent(metrics.accuracy)}
          hint={metrics.accuracy === undefined ? 'Not evaluated yet' : 'on the test split'}
        />
        <Stat label="Macro F1" value={metrics.macroF1 !== undefined ? metrics.macroF1.toFixed(3) : '—'} />
      </div>

      <section className="section">
        <div className="section-head">
          <h2 className="section-title">
            Loss curves
            {liveTask?.task_type === 'train' && <Badge tone="info" live>Live</Badge>}
          </h2>
        </div>
        <div className="card card--pad">
          {run.losses.length > 0 ? (
            <LossCharts losses={run.losses} />
          ) : (
            <p className="muted chart-empty">
              {liveTask ? 'Waiting for the first epoch to finish…' : 'No loss history was recorded for this run.'}
            </p>
          )}
        </div>
      </section>

      <div className="detail-columns">
        {p && (
          <section className="section">
            <div className="section-head"><h2 className="section-title">Configuration</h2></div>
            <ConfigPanel params={p} />
          </section>
        )}

        <section className="section">
          <div className="section-head"><h2 className="section-title">Evaluation results</h2></div>
          {run.classification_report ? (
            <ClassificationReport report={run.classification_report} />
          ) : (
            <EmptyState
              icon="evaluation"
              title={liveTask?.task_type === 'evaluation' ? 'Evaluation in progress' : 'Not evaluated yet'}
              text={
                canEvaluate
                  ? 'Run an evaluation on a held-out split to get per-class precision, recall and F1.'
                  : 'Evaluation becomes available once training completes successfully.'
              }
              actions={
                canEvaluate && !liveTask ? (
                  <button type="button" className="btn btn--primary" onClick={() => onNavigate('evaluation')}>
                    Run evaluation
                  </button>
                ) : undefined
              }
            />
          )}
        </section>
      </div>
    </div>
  )
}

function LivePanel({ task }: { task: ActiveTask }) {
  const i = taskInfo(task)
  return (
    <div className="card card--pad live-panel">
      <div className="live-panel__head">
        <span className="live-panel__title">{TASK_KIND_LABEL[task.task_type]} in progress</span>
        <TaskStatusBadge state={task.state} />
      </div>
      <TaskProgress task={task} />
      {(i.elapsed !== undefined || i.eta !== undefined) && (
        <div className="live-panel__times">
          {i.elapsed !== undefined && <span>Elapsed <b className="num">{formatDuration(i.elapsed)}</b></span>}
          {i.eta !== undefined && <span>ETA <b className="num">{formatDuration(i.eta)}</b></span>}
          {i.patience !== undefined && i.totalPatience !== undefined && (
            <span>Patience <b className="num">{i.patience} / {i.totalPatience}</b></span>
          )}
        </div>
      )}
    </div>
  )
}

function ConfigPanel({ params: p }: { params: ExpParams }) {
  // class_mapping is {class name: index}; list names in index order.
  const classes = Object.entries(p.class_mapping ?? {}).sort(([, a], [, b]) => a - b).map(([name]) => name)
  const device = p.device === 'gpu' ? `GPU ${p.gpu_index}` : p.device.toUpperCase()

  const groups: { title: string; icon: 'database' | 'layers' | 'sliders'; rows: [string, React.ReactNode][] }[] = [
    {
      title: 'Data',
      icon: 'database',
      rows: [
        ['Dataset', p.dataset_name ?? '—'],
        ['Training split', <code key="t">{lastSegment(p.path_to_train)}</code>],
        ['Validation split', p.path_to_validation ? <code key="v">{lastSegment(p.path_to_validation)}</code> : 'Auto 80 / 20 split'],
        ['Sample rate', `${p.sample_rate.toLocaleString()} Hz`],
        ['Segment duration', p.segment_duration != null ? `${p.segment_duration} s` : '—'],
      ],
    },
    {
      title: 'Model',
      icon: 'layers',
      rows: [
        ['Backbone', backboneLabel(p.backbone)],
        ['Pooling', poolingLabel(p.pooling)],
        ['Pretrained', p.pretrained_backbone ? 'Yes' : 'No'],
        ['Backbone frozen', p.freeze_backbone ? 'Yes (head only)' : 'No (full fine-tune)'],
        ['Checkpoint', <code key="c">{lastSegment(p.path_to_checkpoint)}</code>],
      ],
    },
    {
      title: 'Training',
      icon: 'sliders',
      rows: [
        ['Epochs', p.epochs],
        ['Patience', p.patience],
        ['Learning rate', p.lr],
        ['Batch size', p.batch_size],
        ['Workers', p.num_workers],
        ['Device', device],
      ],
    },
  ]

  return (
    <div className="card config-panel">
      {groups.map(g => (
        <div key={g.title} className="config-group">
          <p className="config-group__title"><Icon name={g.icon} size={14} /> {g.title}</p>
          <dl className="config-list">
            {g.rows.map(([k, v]) => (
              <div key={k} className="config-row">
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
      {classes.length > 0 && (
        <div className="config-group">
          <p className="config-group__title"><Icon name="waveform" size={14} /> Classes · {classes.length}</p>
          <div className="class-chips">
            {classes.map(c => <span key={c} className="chip">{c}</span>)}
          </div>
        </div>
      )}
      <details className="config-raw">
        <summary>Raw parameters (JSON)</summary>
        <pre>{JSON.stringify(p, null, 2)}</pre>
      </details>
    </div>
  )
}

function lastSegment(path: string | null): string {
  if (!path) return '—'
  const parts = path.split('/').filter(Boolean)
  return parts.at(-1) ?? path
}

function summarise(run: RunDetail) {
  const val = run.losses.filter(l => l.split_type === 'validation')
  const train = run.losses.filter(l => l.split_type === 'train').sort((a, b) => a.epoch - b.epoch)
  const bestVal = val.length ? val.reduce((best, l) => (l.loss < best.loss ? l : best)) : undefined
  const epochs = run.losses.reduce((m, l) => Math.max(m, l.epoch), 0)

  const report = run.classification_report ?? {}
  const accuracy = typeof report.accuracy === 'number' ? report.accuracy : undefined
  const macro = report['macro avg'] as Record<string, number> | undefined
  const macroF1 = typeof macro?.['f1-score'] === 'number' ? macro['f1-score'] : undefined

  return { bestVal, lastTrain: train.at(-1)?.loss, epochs, accuracy, macroF1 }
}
