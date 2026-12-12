import { useEffect, useMemo, useState } from 'react'
import './Homepage.css'
import { getRuns, deleteRun, type Run } from '../services/runService'
import { downloadBundle } from '../services/deploymentService'
import type { ActiveTask } from '../services/taskService'
import { errorDetail } from '../api/client'
import { isActive, TASK_KIND_LABEL } from '../utils/tasks'
import { formatDateTime } from '../utils/format'
import type { Navigate } from '../types/navigation'
import Icon from '../components/ui/Icon'
import { Badge, RunStatusBadge } from '../components/ui/StatusBadge'
import { Alert, ConfirmDelete, EmptyState, PageHeader, Stat } from '../components/ui/ui'
import TaskProgress from '../components/TaskProgress'

type Filter = 'all' | 'running' | 'trained' | 'failed'

interface Props {
  tasks: ActiveTask[]
  onSelectExperiment: (id: number) => void
  onNavigate: Navigate
}

export default function Homepage({ tasks, onSelectExperiment, onNavigate }: Props) {
  const [runs, setRuns] = useState<Run[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [confirmingId, setConfirmingId] = useState<number | null>(null)
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [downloadingId, setDownloadingId] = useState<number | null>(null)

  // Refetch runs whenever a job starts, changes state or finishes, so statuses
  // and badges stay current without a manual reload.
  const taskKey = tasks.map(t => `${t.task_id}:${t.state}`).sort().join('|')
  useEffect(() => {
    getRuns()
      .then(data => {
        setRuns([...data].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()))
        setLoadError(null)
      })
      .catch(err => setLoadError(errorDetail(err, 'Could not load experiments.')))
  }, [taskKey])

  const liveTaskByRun = useMemo(() => {
    const m = new Map<number, ActiveTask>()
    for (const t of tasks) if (isActive(t)) m.set(t.run_id, t)
    return m
  }, [tasks])

  const isRunningRun = (r: Run) =>
    liveTaskByRun.has(r.id) || r.training_status === 'In Progress' || r.training_status === 'Pending'

  const all = runs ?? []
  const counts = {
    all: all.length,
    running: all.filter(isRunningRun).length,
    trained: all.filter(r => r.training_status === 'Successful').length,
    failed: all.filter(r => r.training_status === 'Failed').length,
  }

  const q = query.trim().toLowerCase()
  const visible = all.filter(r => {
    if (filter === 'running' && !isRunningRun(r)) return false
    if (filter === 'trained' && r.training_status !== 'Successful') return false
    if (filter === 'failed' && r.training_status !== 'Failed') return false
    if (q && !r.name.toLowerCase().includes(q) && !(r.description ?? '').toLowerCase().includes(q)) return false
    return true
  })

  async function handleDelete(id: number) {
    setDeletingId(id)
    setActionError(null)
    try {
      await deleteRun(id)
      setRuns(prev => (prev ?? []).filter(r => r.id !== id))
    } catch (err) {
      setActionError(errorDetail(err, 'Could not delete the experiment.'))
    } finally {
      setDeletingId(null)
      setConfirmingId(null)
    }
  }

  async function handleDownload(id: number) {
    setDownloadingId(id)
    try {
      await downloadBundle(id)
    } catch (err) {
      setActionError(errorDetail(err, 'Could not prepare the bundle download.'))
    } finally {
      setDownloadingId(null)
    }
  }

  return (
    <div className="page">
      <PageHeader
        eyebrow="Workspace"
        icon="overview"
        title="Overview"
        summary="All your experiments in one place: training status, evaluation results and deployable bundles."
        actions={
          <>
            <button type="button" className="btn btn--secondary" onClick={() => onNavigate('datasets')}>
              <Icon name="upload" size={15} /> Upload dataset
            </button>
            <button type="button" className="btn btn--primary" onClick={() => onNavigate('training')}>
              <Icon name="plus" size={15} /> New training
            </button>
          </>
        }
      />

      <div className="stat-grid">
        <Stat icon="layers" label="Experiments" value={runs ? counts.all : '–'} />
        <Stat icon="check" label="Trained" value={runs ? counts.trained : '–'} />
        <Stat icon="evaluation" label="Evaluated" value={runs ? all.filter(r => r.has_evaluation).length : '–'} />
        <Stat icon="package" label="Bundles" value={runs ? all.filter(r => r.deploy_artifact_key).length : '–'} />
        <Stat
          icon="activity"
          label="Running now"
          value={liveTaskByRun.size}
          hint={
            liveTaskByRun.size > 0 ? (
              <button type="button" className="link-btn" onClick={() => onNavigate('activity-monitor')}>
                Open monitor <Icon name="arrow-right" size={12} />
              </button>
            ) : 'No active jobs'
          }
        />
      </div>

      {loadError && <div className="section"><Alert tone="err">{loadError}</Alert></div>}
      {actionError && (
        <div className="section"><Alert tone="err" onDismiss={() => setActionError(null)}>{actionError}</Alert></div>
      )}

      <section className="section">
        <div className="section-head overview-toolbar">
          <h2 className="section-title">Experiments</h2>
          {all.length > 0 && (
            <div className="overview-toolbar__controls">
              <div className="segmented" role="tablist" aria-label="Filter experiments">
                {(['all', 'running', 'trained', 'failed'] as Filter[]).map(f => (
                  <button
                    key={f}
                    type="button"
                    role="tab"
                    aria-selected={filter === f}
                    className={`segmented__btn${filter === f ? ' is-active' : ''}`}
                    onClick={() => setFilter(f)}
                  >
                    {f[0].toUpperCase() + f.slice(1)}
                    <span className="segmented__count">{counts[f]}</span>
                  </button>
                ))}
              </div>
              <label className="search">
                <Icon name="search" size={14} />
                <input
                  type="search"
                  placeholder="Search experiments"
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                  aria-label="Search experiments"
                />
              </label>
            </div>
          )}
        </div>

        {runs === null ? (
          !loadError && (
            <div className="experiment-grid">
              {[0, 1, 2].map(i => <div key={i} className="skeleton" style={{ height: 168 }} />)}
            </div>
          )
        ) : all.length === 0 ? (
          <GettingStarted onNavigate={onNavigate} />
        ) : visible.length === 0 ? (
          <EmptyState
            icon="search"
            title="No experiments match"
            text="Try a different filter or search term."
            actions={
              <button type="button" className="btn btn--secondary" onClick={() => { setFilter('all'); setQuery('') }}>
                Clear filters
              </button>
            }
          />
        ) : (
          <div className="experiment-grid">
            {visible.map(run => {
              const live = liveTaskByRun.get(run.id)
              return (
                <article
                  key={run.id}
                  className={`exp-card${live ? ' exp-card--live' : ''}`}
                  onClick={() => onSelectExperiment(run.id)}
                  onKeyDown={e => { if (e.key === 'Enter') onSelectExperiment(run.id) }}
                  tabIndex={0}
                  role="link"
                  aria-label={`Open experiment ${run.name}`}
                >
                  <header className="exp-card__head">
                    <h3 className="exp-card__name">{run.name}</h3>
                    <ConfirmDelete
                      confirming={confirmingId === run.id}
                      busy={deletingId === run.id}
                      label="Delete experiment"
                      onAsk={() => setConfirmingId(run.id)}
                      onConfirm={() => handleDelete(run.id)}
                      onCancel={() => setConfirmingId(null)}
                    />
                  </header>

                  <p className={`exp-card__desc${run.description ? '' : ' is-empty'}`}>
                    {run.description || 'No description'}
                  </p>

                  {live && (
                    <div className="exp-card__live">
                      <span className="exp-card__live-label">{TASK_KIND_LABEL[live.task_type]}</span>
                      <TaskProgress task={live} compact />
                    </div>
                  )}

                  <footer className="exp-card__foot">
                    <div className="exp-card__badges">
                      <RunStatusBadge status={run.training_status} />
                      {run.has_evaluation && <Badge tone="violet">Evaluated</Badge>}
                      {run.deploy_artifact_key && (
                        <button
                          type="button"
                          className="badge badge--accent exp-card__bundle"
                          title={`Download bundle: ${run.deploy_name ?? 'bundle'}`}
                          onClick={e => { e.stopPropagation(); handleDownload(run.id) }}
                          disabled={downloadingId === run.id}
                        >
                          <Icon name="download" size={12} />
                          {downloadingId === run.id ? 'Preparing…' : 'Bundle'}
                        </button>
                      )}
                    </div>
                    <span className="exp-card__date">{formatDateTime(run.created_at)}</span>
                  </footer>
                </article>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}

function GettingStarted({ onNavigate }: { onNavigate: Navigate }) {
  const steps = [
    { n: 1, title: 'Upload a dataset', text: 'A folder of .wav files organised as split / class / file.', page: 'datasets' as const, cta: 'Go to Datasets' },
    { n: 2, title: 'Train a model', text: 'Pick a pretrained backbone and pooling method, then start training.', page: 'training' as const, cta: 'Configure training' },
    { n: 3, title: 'Evaluate', text: 'Score the model on a held-out split and read the classification report.', page: 'evaluation' as const, cta: 'Open Evaluation' },
    { n: 4, title: 'Deploy', text: 'Package the model into a self-contained Docker inference bundle.', page: 'deployment' as const, cta: 'Open Deployment' },
  ]
  return (
    <div className="getting-started card">
      <div className="getting-started__intro">
        <p className="card__title">Build your first audio classifier</p>
        <p className="card__subtitle">No experiments yet. Follow the pipeline from raw audio to a deployable model.</p>
      </div>
      <ol className="getting-started__steps">
        {steps.map(s => (
          <li key={s.n} className="gs-step">
            <span className="gs-step__n">{s.n}</span>
            <p className="gs-step__title">{s.title}</p>
            <p className="gs-step__text">{s.text}</p>
            <button type="button" className="link-btn" onClick={() => onNavigate(s.page)}>
              {s.cta} <Icon name="arrow-right" size={12} />
            </button>
          </li>
        ))}
      </ol>
    </div>
  )
}
