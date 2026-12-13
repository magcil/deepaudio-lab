import { useEffect, useState } from 'react'
import './Deployment.css'
import { getRuns, type Run } from '../services/runService'
import { createBundle, downloadBundle } from '../services/deploymentService'
import type { ActiveTask } from '../services/taskService'
import { errorDetail } from '../api/client'
import { isActive, isFailed } from '../utils/tasks'
import { formatDateTime } from '../utils/format'
import type { Navigate } from '../types/navigation'
import Icon from '../components/ui/Icon'
import { Badge } from '../components/ui/StatusBadge'
import { Alert, EmptyState, Field, PageHeader } from '../components/ui/ui'
import TaskProgress from '../components/TaskProgress'

const TRAINING_SUCCESS = 'Successful'

interface Props {
  tasks: ActiveTask[]
  onNavigate: Navigate
  onJobStarted?: () => void
}

export default function Deployment({ tasks, onNavigate, onJobStarted }: Props) {
  const [runs, setRuns] = useState<Run[] | null>(null)
  const [selectedRunId, setSelectedRunId] = useState<number | ''>('')
  const [bundleName, setBundleName] = useState('')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [createdName, setCreatedName] = useState<string | null>(null)
  const [downloading, setDownloading] = useState<number | null>(null)
  const [downloadError, setDownloadError] = useState<string | null>(null)

  const deployTasks = tasks.filter(t => t.task_type === 'deployment')
  const deployKey = deployTasks.map(t => `${t.task_id}:${t.state}`).sort().join('|')

  // Refetch when a packaging job starts or finishes so the bundle list stays current.
  useEffect(() => {
    getRuns().then(setRuns).catch(() => setRuns(prev => prev ?? []))
  }, [deployKey])

  const packagingByRun = new Map(deployTasks.filter(isActive).map(t => [t.run_id, t]))
  const failedByRun = new Map(deployTasks.filter(isFailed).map(t => [t.run_id, t]))

  const all = runs ?? []
  const trainedRuns = all.filter(r => r.training_status === TRAINING_SUCCESS)
  // The backend allows one deployment per run: it rejects runs that already
  // have a bundle or a (running or failed) packaging job.
  const deployableRuns = trainedRuns.filter(
    r => r.deploy_artifact_key === null && !packagingByRun.has(r.id) && !failedByRun.has(r.id),
  )
  const bundleRows = all
    .filter(r => r.deploy_artifact_key !== null || packagingByRun.has(r.id) || failedByRun.has(r.id))
    .sort((a, b) => Number(packagingByRun.has(b.id)) - Number(packagingByRun.has(a.id)))

  async function handleCreate(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!selectedRunId || !bundleName.trim()) return
    setCreating(true)
    setCreateError(null)
    setCreatedName(null)
    try {
      await createBundle(Number(selectedRunId), bundleName.trim())
      setCreatedName(bundleName.trim())
      setBundleName('')
      setSelectedRunId('')
      onJobStarted?.()
    } catch (err) {
      setCreateError(errorDetail(err, 'Failed to start bundle creation.'))
    } finally {
      setCreating(false)
    }
  }

  async function handleDownload(runId: number) {
    setDownloading(runId)
    setDownloadError(null)
    try {
      await downloadBundle(runId)
    } catch (err) {
      setDownloadError(errorDetail(err, 'Could not prepare the download.'))
    } finally {
      setDownloading(null)
    }
  }

  return (
    <div className="page">
      <PageHeader
        eyebrow="Pipeline · Step 4"
        icon="package"
        title="Deployment"
        summary="Package a trained model into a self-contained inference bundle you can run anywhere Docker runs."
      />

      <div className="deploy-top">
        <form className="card form-section" onSubmit={handleCreate}>
          <div className="form-section__head">
            <span className="form-section__step"><Icon name="package" size={14} /></span>
            <div>
              <h3 className="form-section__title">Create a bundle</h3>
              <p className="form-section__desc">Experiments that finished training successfully and don't have a bundle yet.</p>
            </div>
          </div>

          <div className="deploy-form">
            <Field
              label="Experiment"
              htmlFor="deploy-run"
              help={
                runs !== null && trainedRuns.length === 0 ? (
                  <>No trained experiments yet. <button type="button" className="link-btn" onClick={() => onNavigate('training')}>Train one first</button>.</>
                ) : runs !== null && deployableRuns.length === 0 ? (
                  'Every trained experiment already has a bundle. Each experiment can be packaged once.'
                ) : 'Each experiment can be packaged once.'
              }
            >
              <select
                id="deploy-run"
                className="select"
                value={selectedRunId}
                onChange={e => setSelectedRunId(e.target.value === '' ? '' : Number(e.target.value))}
              >
                <option value="">{runs === null ? 'Loading…' : 'Select a trained experiment'}</option>
                {deployableRuns.map(r => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </select>
            </Field>

            <Field label="Bundle name" htmlFor="deploy-name" help="Used for the ZIP file and Docker image name.">
              <input
                id="deploy-name"
                className="input"
                type="text"
                placeholder="e.g. gtzan-classifier-v1"
                value={bundleName}
                onChange={e => setBundleName(e.target.value)}
                maxLength={128}
              />
            </Field>

            {createError && <Alert tone="err" onDismiss={() => setCreateError(null)}>{createError}</Alert>}
            {createdName && (
              <Alert tone="ok" title={`Packaging “${createdName}”`} onDismiss={() => setCreatedName(null)}>
                It will appear below as soon as it's ready.{' '}
                <button type="button" className="link-btn" onClick={() => onNavigate('activity-monitor')}>Open Activity Monitor</button>
              </Alert>
            )}

            <div>
              <button type="submit" className="btn btn--primary" disabled={creating || !selectedRunId || !bundleName.trim()}>
                {creating ? 'Starting…' : <><Icon name="package" size={15} /> Create bundle</>}
              </button>
            </div>
          </div>
        </form>

        <div className="card card--pad how-card">
          <p className="card__title">Running a bundle</p>
          <p className="card__subtitle">Each ZIP contains the model weights, class mapping and a ready-to-build inference server.</p>
          <ol className="how-steps">
            <li><span>1</span><div><b>Download & unzip</b><code>unzip my-bundle.zip</code></div></li>
            <li><span>2</span><div><b>Build the image</b><code>docker build -t my-bundle .</code></div></li>
            <li><span>3</span><div><b>Run the server</b><p>Follow the bundle's README for the run command and API.</p></div></li>
          </ol>
        </div>
      </div>

      <section className="section">
        <div className="section-head">
          <h2 className="section-title">Bundles <span className="count">{bundleRows.length || ''}</span></h2>
        </div>

        {downloadError && <div style={{ marginBottom: 12 }}><Alert tone="err" onDismiss={() => setDownloadError(null)}>{downloadError}</Alert></div>}

        {runs === null ? (
          <div className="skeleton" style={{ height: 160 }} />
        ) : bundleRows.length === 0 ? (
          <EmptyState icon="package" title="No bundles yet" text="Create a bundle from a trained experiment and it will show up here, ready to download." />
        ) : (
          <div className="card table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Experiment</th>
                  <th>Bundle</th>
                  <th>Status</th>
                  <th>Created</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {bundleRows.map(run => {
                  const packaging = packagingByRun.get(run.id)
                  const failed = !packaging ? failedByRun.get(run.id) : undefined
                  return (
                    <tr key={run.id}>
                      <td className="deploy-cell-name">{run.name}</td>
                      <td>{run.deploy_name ? <span className="chip">{run.deploy_name}</span> : <span className="faint">—</span>}</td>
                      <td className="deploy-cell-status">
                        {packaging ? (
                          <TaskProgress task={packaging} compact />
                        ) : failed && !run.deploy_artifact_key ? (
                          <Badge tone="err">Packaging failed</Badge>
                        ) : (
                          <Badge tone="ok">Ready</Badge>
                        )}
                      </td>
                      <td className="faint">{formatDateTime(run.created_at)}</td>
                      <td className="deploy-cell-action">
                        {run.deploy_artifact_key && !packaging && (
                          <button
                            type="button"
                            className="btn btn--secondary btn--sm"
                            onClick={() => handleDownload(run.id)}
                            disabled={downloading === run.id}
                          >
                            <Icon name="download" size={13} />
                            {downloading === run.id ? 'Preparing…' : 'Download'}
                          </button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
