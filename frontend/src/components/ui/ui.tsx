import type { ReactNode } from 'react'
import Icon, { type IconName } from './Icon'

export function PageHeader({
  eyebrow,
  icon,
  title,
  summary,
  actions,
}: {
  eyebrow?: string
  icon?: IconName
  title: ReactNode
  summary?: ReactNode
  actions?: ReactNode
}) {
  return (
    <header className="page-header">
      <div>
        {eyebrow && (
          <p className="page-header__eyebrow">
            {icon && <Icon name={icon} size={14} />}
            {eyebrow}
          </p>
        )}
        <h1 className="page-header__title">{title}</h1>
        {summary && <p className="page-header__summary">{summary}</p>}
      </div>
      {actions && <div className="page-header__actions">{actions}</div>}
    </header>
  )
}

type AlertTone = 'err' | 'ok' | 'warn' | 'info'
const ALERT_ICON: Record<AlertTone, IconName> = { err: 'alert', ok: 'check', warn: 'alert', info: 'info' }

export function Alert({
  tone,
  title,
  children,
  onDismiss,
}: {
  tone: AlertTone
  title?: ReactNode
  children?: ReactNode
  onDismiss?: () => void
}) {
  return (
    <div className={`alert alert--${tone}`} role={tone === 'err' ? 'alert' : 'status'}>
      <Icon name={ALERT_ICON[tone]} size={16} />
      <div className="alert__body">
        {title && <div className="alert__title">{title}</div>}
        {children}
      </div>
      {onDismiss && (
        <button type="button" className="icon-btn" style={{ width: 22, height: 22, color: 'inherit' }} onClick={onDismiss} aria-label="Dismiss">
          <Icon name="x" size={14} />
        </button>
      )}
    </div>
  )
}

export function EmptyState({
  icon,
  title,
  text,
  actions,
}: {
  icon: IconName
  title: ReactNode
  text?: ReactNode
  actions?: ReactNode
}) {
  return (
    <div className="empty">
      <div className="empty__icon"><Icon name={icon} size={22} /></div>
      <p className="empty__title">{title}</p>
      {text && <p className="empty__text">{text}</p>}
      {actions && <div className="empty__actions">{actions}</div>}
    </div>
  )
}

export function ProgressBar({
  value,
  tone,
  indeterminate = false,
  label,
}: {
  value: number
  tone?: 'ok' | 'err'
  indeterminate?: boolean
  label?: string
}) {
  const pct = Math.max(0, Math.min(100, value))
  return (
    <div
      className={`progress${tone ? ` progress--${tone}` : ''}${indeterminate ? ' progress--indeterminate' : ''}`}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={indeterminate ? undefined : Math.round(pct)}
      aria-label={label}
    >
      <div className="progress__fill" style={{ width: `${pct}%` }} />
    </div>
  )
}

export function Stat({ label, value, hint, icon }: { label: ReactNode; value: ReactNode; hint?: ReactNode; icon?: IconName }) {
  return (
    <div className="stat">
      <span className="stat__label">
        {icon && <Icon name={icon} size={14} />}
        {label}
      </span>
      <span className="stat__value">{value}</span>
      {hint && <span className="stat__hint">{hint}</span>}
    </div>
  )
}

/** Label + control + help/error text. */
export function Field({
  label,
  htmlFor,
  tag,
  help,
  error,
  className,
  children,
}: {
  label: ReactNode
  htmlFor?: string
  tag?: ReactNode
  help?: ReactNode
  error?: string
  className?: string
  children: ReactNode
}) {
  return (
    <div className={`field${className ? ` ${className}` : ''}`}>
      <label className="field__label" htmlFor={htmlFor}>
        {label}
        {tag && <span className="field__tag">{tag}</span>}
      </label>
      {children}
      {error ? <span className="field__error">{error}</span> : help ? <span className="field__help">{help}</span> : null}
    </div>
  )
}

/** Numbered card used for each step of a multi-part form. */
export function FormSection({
  step,
  title,
  description,
  children,
}: {
  step: number
  title: ReactNode
  description?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="card form-section">
      <div className="form-section__head">
        <span className="form-section__step">{step}</span>
        <div>
          <h3 className="form-section__title">{title}</h3>
          {description && <p className="form-section__desc">{description}</p>}
        </div>
      </div>
      {children}
    </section>
  )
}

/** Yes / No style segmented toggle. */
export function YesNo({ value, onChange, label }: { value: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      <button type="button" role="radio" aria-checked={value} className={`segmented__btn${value ? ' is-active' : ''}`} onClick={() => onChange(true)}>
        Yes
      </button>
      <button type="button" role="radio" aria-checked={!value} className={`segmented__btn${!value ? ' is-active' : ''}`} onClick={() => onChange(false)}>
        No
      </button>
    </div>
  )
}

/** CPU / GPU / MPS selector. Unavailable devices stay selectable (the worker falls back to CPU) but are dimmed. */
export function DeviceSelector({
  value,
  onChange,
  cudaAvailable,
  mpsAvailable,
}: {
  value: 'cpu' | 'gpu' | 'mps'
  onChange: (d: 'cpu' | 'gpu' | 'mps') => void
  cudaAvailable: boolean
  mpsAvailable: boolean
}) {
  const devices: { id: 'cpu' | 'gpu' | 'mps'; label: string; available: boolean; title?: string }[] = [
    { id: 'cpu', label: 'CPU', available: true },
    { id: 'gpu', label: 'GPU', available: cudaAvailable, title: cudaAvailable ? undefined : 'No CUDA GPU detected' },
    { id: 'mps', label: 'MPS', available: mpsAvailable, title: mpsAvailable ? undefined : 'MPS not available' },
  ]
  return (
    <div className="segmented" role="radiogroup" aria-label="Device">
      {devices.map(d => (
        <button
          key={d.id}
          type="button"
          role="radio"
          aria-checked={value === d.id}
          title={d.title}
          className={`segmented__btn${value === d.id ? ' is-active' : ''}${d.available ? '' : ' is-unavailable'}`}
          onClick={() => onChange(d.id)}
        >
          {d.label}
        </button>
      ))}
    </div>
  )
}

/** Trash icon that turns into an inline "Delete? Yes / Cancel" confirmation. */
export function ConfirmDelete({
  confirming,
  onAsk,
  onConfirm,
  onCancel,
  label = 'Delete',
  busy = false,
}: {
  confirming: boolean
  onAsk: () => void
  onConfirm: () => void
  onCancel: () => void
  label?: string
  busy?: boolean
}) {
  if (!confirming) {
    return (
      <button
        type="button"
        className="icon-btn icon-btn--danger"
        title={label}
        aria-label={label}
        onClick={e => { e.stopPropagation(); onAsk() }}
      >
        <Icon name="trash" size={15} />
      </button>
    )
  }
  return (
    <span className="confirm-inline" onClick={e => e.stopPropagation()}>
      Delete?
      <button type="button" className="btn btn--danger btn--sm" onClick={onConfirm} disabled={busy}>
        {busy ? 'Deleting…' : 'Yes'}
      </button>
      <button type="button" className="btn btn--ghost btn--sm" onClick={onCancel} disabled={busy}>Cancel</button>
    </span>
  )
}
