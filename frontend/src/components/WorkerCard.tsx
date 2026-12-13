import Icon from './ui/Icon'

interface Props {
  loaded: boolean
  online: boolean
  cudaAvailable: boolean
  gpuCount: number
  mpsAvailable: boolean
}

/** Shows what the training worker reported: whether it is online and which accelerators it has. */
export default function WorkerCard({ loaded, online, cudaAvailable, gpuCount, mpsAvailable }: Props) {
  const rows = [
    { label: 'CPU', ok: online, detail: online ? 'Available' : '—' },
    {
      label: 'CUDA GPU',
      ok: online && cudaAvailable,
      detail: online && cudaAvailable ? `${gpuCount} device${gpuCount === 1 ? '' : 's'}` : 'Not detected',
    },
    { label: 'Apple MPS', ok: online && mpsAvailable, detail: online && mpsAvailable ? 'Available' : 'Not detected' },
  ]

  return (
    <div className="card card--pad worker-card">
      <div className="worker-card__head">
        <p className="card__title"><Icon name="cpu" size={14} /> Training worker</p>
        {loaded && (
          <span className={`badge ${online ? 'badge--ok' : 'badge--err'}`}>
            <span className="badge__dot" />
            {online ? 'Online' : 'Offline'}
          </span>
        )}
      </div>
      <ul className="worker-card__list">
        {rows.map(r => (
          <li key={r.label}>
            <span className={`worker-dot${r.ok ? ' is-ok' : ''}`} />
            <span className="worker-card__label">{r.label}</span>
            <span className="worker-card__detail">{loaded ? r.detail : '…'}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
