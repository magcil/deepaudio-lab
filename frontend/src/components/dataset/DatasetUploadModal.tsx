import { useEffect } from 'react'
import './DatasetUploadModal.css'
import Icon from '../ui/Icon'
import { Field } from '../ui/ui'

interface Props {
  name: string
  description: string
  onNameChange: (value: string) => void
  onDescriptionChange: (value: string) => void
  onContinue: () => void
  onCancel: () => void
}

export default function DatasetUploadModal({
  name,
  description,
  onNameChange,
  onDescriptionChange,
  onContinue,
  onCancel,
}: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onCancel() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  return (
    <div className="modal-overlay" onClick={onCancel}>
      <form
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ds-modal-title"
        onClick={e => e.stopPropagation()}
        onSubmit={e => { e.preventDefault(); if (name.trim()) onContinue() }}
      >
        <header className="modal__head">
          <span className="modal__icon"><Icon name="database" size={18} /></span>
          <div>
            <h2 id="ds-modal-title" className="modal__title">New dataset</h2>
            <p className="modal__subtitle">Name it, then pick the top-level folder to upload.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onCancel} aria-label="Close">
            <Icon name="x" size={16} />
          </button>
        </header>

        <div className="modal__body">
          <Field label="Name" htmlFor="ds-name" help="Must be unique among your datasets.">
            <input
              id="ds-name"
              className="input"
              type="text"
              placeholder="e.g. urban-sounds-v1"
              value={name}
              onChange={e => onNameChange(e.target.value)}
              autoFocus
            />
          </Field>

          <Field label="Description" tag="optional" htmlFor="ds-desc">
            <textarea
              id="ds-desc"
              className="textarea"
              rows={3}
              placeholder="What's in this dataset?"
              value={description}
              onChange={e => onDescriptionChange(e.target.value)}
            />
          </Field>

          <p className="field__help modal__note">
            <Icon name="info" size={13} />
            <span>Only <code>.wav</code> files are uploaded. Files go straight to storage, so large datasets don't pass through the API.</span>
          </p>
        </div>

        <footer className="modal__actions">
          <button type="button" className="btn btn--ghost" onClick={onCancel}>Cancel</button>
          <button type="submit" className="btn btn--primary" disabled={!name.trim()}>
            <Icon name="folder" size={15} /> Choose folder
          </button>
        </footer>
      </form>
    </div>
  )
}
