import { useState, useEffect } from 'react'
import './Datasets.css'
import DatasetUpload, { type FileEntry, type DatasetMeta } from '../components/dataset/DatasetUpload'
import UploadProgress from '../components/dataset/UploadProgress'
import { getPresignedUrls, uploadFileToPresignedUrl, confirmDataset, markDatasetError, getDatasets, getStorageLimits, deleteDataset, type Dataset } from '../services/datasetService'
import { ApiError, errorDetail } from '../api/client'
import { formatBytes, formatDate } from '../utils/format'
import type { Navigate } from '../types/navigation'
import Icon from '../components/ui/Icon'
import { Badge } from '../components/ui/StatusBadge'
import { Alert, ConfirmDelete, EmptyState, PageHeader, ProgressBar } from '../components/ui/ui'

const STATUS_BADGE: Record<string, { tone: 'ok' | 'info' | 'err'; label: string; live?: boolean }> = {
  ready: { tone: 'ok', label: 'Ready' },
  uploading: { tone: 'info', label: 'Uploading', live: true },
  error: { tone: 'err', label: 'Upload failed' },
}

/** First message from a FastAPI 422 body (`detail: [{ msg }]`), without pydantic's "Value error, " prefix. */
function validationMessage(err: ApiError): string | null {
  try {
    const detail = JSON.parse(err.message)?.detail
    const msg = Array.isArray(detail) ? detail[0]?.msg : null
    return typeof msg === 'string' ? msg.replace(/^Value error, /, '') : null
  } catch {
    return null
  }
}

export default function Datasets({ onNavigate }: { onNavigate: Navigate }) {
  const [progress, setProgress] = useState<{ name: string; uploaded: number; total: number } | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [uploadDone, setUploadDone] = useState<string | null>(null)
  const [datasets, setDatasets] = useState<Dataset[] | null>(null)
  const [confirmingId, setConfirmingId] = useState<number | null>(null)
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [storageLimit, setStorageLimit] = useState<number | null>(null)

  function fetchDatasets() {
    getDatasets()
      .then(data => setDatasets([...data].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())))
      .catch(() => setDatasets(prev => prev ?? []))
  }

  useEffect(() => {
    fetchDatasets()
    getStorageLimits().then(l => setStorageLimit(l.user_space_limit)).catch(() => {})
  }, [])

  async function handleDelete(id: number) {
    setDeletingId(id)
    try {
      await deleteDataset(id)
      setDatasets(prev => (prev ?? []).filter(ds => ds.id !== id))
    } catch (err) {
      setUploadError(errorDetail(err, 'Could not delete the dataset.'))
    } finally {
      setDeletingId(null)
      setConfirmingId(null)
    }
  }

  async function handleFilesSelected(entries: FileEntry[], meta: DatasetMeta) {
    setUploadError(null)
    setUploadDone(null)
    if (entries.length === 0) {
      setUploadError('The selected folder contains no .wav files.')
      return
    }
    // Each file's exact size is signed into its upload URL and checked against the quota.
    const files = entries.map(e => ({ path: e.path, size: e.file.size }))
    let data
    try {
      data = await getPresignedUrls(files, meta.name, meta.description)
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 409) setUploadError('A dataset with that name already exists.')
        else if (err.status === 413) setUploadError(
          storageLimit !== null
            ? `This upload would exceed your ${formatBytes(storageLimit)} storage limit.`
            : 'No more space for dataset uploading.'
        )
        else if (err.status === 507) setUploadError('The platform is currently at storage capacity. Please try again later or contact an administrator.')
        else if (err.status === 422) setUploadError(validationMessage(err) ?? 'Some files in this folder cannot be uploaded.')
        else setUploadError(errorDetail(err, 'Could not start the upload.'))
      } else {
        setUploadError('An unexpected error occurred.')
      }
      return
    }

    setProgress({ name: meta.name, uploaded: 0, total: data.urls.length })
    fetchDatasets() // shows the new dataset as "Uploading"

    const CONCURRENCY = 10
    const MAX_ATTEMPTS = 3
    // O(1) path -> entry lookup (avoids an O(n) scan per file).
    const entryByPath = new Map(entries.map(e => [e.path, e]))
    let aborted = false

    // Retry a single upload a few times with exponential backoff so a transient
    // network blip on one file doesn't fail the whole dataset.
    const uploadWithRetry = async (url: string, file: File) => {
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        try {
          await uploadFileToPresignedUrl(url, file)
          return
        } catch (err) {
          if (attempt === MAX_ATTEMPTS) throw err
          await new Promise(r => setTimeout(r, 500 * 2 ** (attempt - 1)))
        }
      }
    }

    try {
      const queue = data.urls.slice()
      const worker = async () => {
        // Stop pulling new work once any worker has failed.
        while (queue.length > 0 && !aborted) {
          const item = queue.shift()!
          const entry = entryByPath.get(item.path)!
          await uploadWithRetry(item.url, entry.file)
          setProgress(prev => prev && { ...prev, uploaded: prev.uploaded + 1 })
        }
      }
      await Promise.all(Array.from({ length: CONCURRENCY }, worker))
    } catch {
      aborted = true
      await markDatasetError(data.dataset_id).catch(() => {})
      setProgress(null)
      setUploadError('Upload failed. Please try again.')
      fetchDatasets()
      return
    }

    try {
      // The server measures what actually arrived in storage.
      await confirmDataset(data.dataset_id)
      fetchDatasets()
    } catch (err) {
      setProgress(null)
      setUploadError(errorDetail(err, 'Could not finish the upload. Please try again.'))
      fetchDatasets()
      return
    }

    setUploadDone(meta.name)
    setTimeout(() => setProgress(null), 1200)
  }

  const used = (datasets ?? []).reduce((sum, d) => sum + (d.size_bytes ?? 0), 0)
  const usedPct = storageLimit ? (used / storageLimit) * 100 : 0
  const uploading = progress !== null && progress.uploaded < progress.total

  return (
    <div className="page">
      <PageHeader
        eyebrow="Pipeline · Step 1"
        icon="database"
        title="Datasets"
        summary="Upload folders of labelled .wav files once and reuse them across as many experiments as you like."
        actions={<DatasetUpload onFilesSelected={handleFilesSelected} disabled={uploading} />}
      />

      <div className="ds-top">
        <div className="card card--pad storage-card">
          <div className="storage-card__head">
            <p className="card__title">Storage</p>
            <span className="storage-card__value num">
              {formatBytes(used)}
              {storageLimit !== null && <span className="faint"> / {formatBytes(storageLimit)}</span>}
            </span>
          </div>
          <ProgressBar value={usedPct} tone={usedPct >= 90 ? 'err' : undefined} label="Storage used" />
          <p className="field__help">
            {storageLimit !== null
              ? `${formatBytes(Math.max(0, storageLimit - used))} free · ${(datasets ?? []).length} dataset${(datasets ?? []).length === 1 ? '' : 's'}`
              : 'Storage limit unavailable.'}
          </p>
        </div>

        <div className="card card--pad structure-card">
          <p className="card__title">Expected folder layout</p>
          <p className="card__subtitle">One folder per split, one sub-folder per class. Folder names become labels.</p>
          <pre className="tree">{`my_dataset/
├── train/
│   ├── dog_bark/  *.wav
│   └── siren/     *.wav
├── validation/
└── test/`}</pre>
        </div>
      </div>

      {(uploadError || uploadDone || progress) && (
        <div className="ds-feedback">
          {progress && <UploadProgress name={progress.name} uploaded={progress.uploaded} total={progress.total} />}
          {uploadError && <Alert tone="err" onDismiss={() => setUploadError(null)}>{uploadError}</Alert>}
          {uploadDone && !progress && (
            <Alert tone="ok" title={`“${uploadDone}” is ready`} onDismiss={() => setUploadDone(null)}>
              <button type="button" className="link-btn" onClick={() => onNavigate('training')}>Train a model on it</button>
            </Alert>
          )}
        </div>
      )}

      <section className="section">
        <div className="section-head">
          <h2 className="section-title">Your datasets <span className="count">{datasets?.length ?? ''}</span></h2>
        </div>

        {datasets === null ? (
          <div className="ds-grid">
            {[0, 1, 2].map(i => <div key={i} className="skeleton" style={{ height: 150 }} />)}
          </div>
        ) : datasets.length === 0 ? (
          <EmptyState
            icon="database"
            title="No datasets yet"
            text="Upload a folder of .wav files organised by split and class to get started."
            actions={<DatasetUpload onFilesSelected={handleFilesSelected} disabled={uploading} />}
          />
        ) : (
          <div className="ds-grid">
            {datasets.map(ds => {
              const badge = STATUS_BADGE[ds.status] ?? { tone: 'info' as const, label: ds.status }
              return (
                <article key={ds.id} className="card ds-card">
                  <header className="ds-card__head">
                    <span className="ds-card__icon"><Icon name="folder" size={17} /></span>
                    <div className="ds-card__title">
                      <h3 className="ds-card__name">{ds.name}</h3>
                      <Badge tone={badge.tone} live={badge.live}>{badge.label}</Badge>
                    </div>
                    <ConfirmDelete
                      confirming={confirmingId === ds.id}
                      busy={deletingId === ds.id}
                      label="Delete dataset"
                      onAsk={() => setConfirmingId(ds.id)}
                      onConfirm={() => handleDelete(ds.id)}
                      onCancel={() => setConfirmingId(null)}
                    />
                  </header>
                  <p className={`ds-card__desc${ds.description ? '' : ' is-empty'}`}>{ds.description || 'No description'}</p>
                  <dl className="ds-card__stats">
                    <div><dt>Files</dt><dd className="num">{ds.num_files?.toLocaleString() ?? '—'}</dd></div>
                    <div><dt>Size</dt><dd className="num">{formatBytes(ds.size_bytes)}</dd></div>
                    <div><dt>Uploaded</dt><dd>{formatDate(ds.created_at)}</dd></div>
                  </dl>
                  {ds.status === 'ready' && (
                    <button type="button" className="link-btn ds-card__cta" onClick={() => onNavigate('training')}>
                      Train on this dataset <Icon name="arrow-right" size={12} />
                    </button>
                  )}
                </article>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}
