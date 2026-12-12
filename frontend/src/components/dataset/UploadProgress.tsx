import Icon from '../ui/Icon'
import { ProgressBar } from '../ui/ui'

interface Props {
  name: string
  uploaded: number
  total: number
}

export default function UploadProgress({ name, uploaded, total }: Props) {
  const pct = total > 0 ? (uploaded / total) * 100 : 0
  const done = uploaded >= total

  return (
    <div className="card card--pad" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <Icon name={done ? 'check' : 'upload'} size={16} style={{ color: done ? 'var(--ok)' : 'var(--accent)' }} />
        <span style={{ flex: 1, fontWeight: 600 }}>
          {done ? 'Finalising' : 'Uploading'} “{name}”
        </span>
        <span className="num muted" style={{ fontSize: 13 }}>
          {uploaded.toLocaleString()} / {total.toLocaleString()} files · {Math.round(pct)}%
        </span>
      </div>
      <ProgressBar value={pct} tone={done ? 'ok' : undefined} label="Upload progress" />
      {!done && <p className="field__help">Keep this tab open until the upload finishes.</p>}
    </div>
  )
}
