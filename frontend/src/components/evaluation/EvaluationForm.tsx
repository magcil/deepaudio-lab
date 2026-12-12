import { useState, useEffect } from 'react'
import EvalHyperparametersSection from './EvalHyperparametersSection'
import { startEvaluation, getEvaluationOptions, getEvaluationLimits, getTrainRuns, type TrainRun, type EvaluationLimits, type EvaluationOptions } from '../../services/evaluationService'
import { getDatasetSplits } from '../../services/datasetService'
import { ApiError, errorDetail } from '../../api/client'
import type { Navigate } from '../../types/navigation'
import Icon from '../ui/Icon'
import { Alert, Field, FormSection } from '../ui/ui'
import WorkerCard from '../WorkerCard'
import '../training/TrainingForm.css'

export interface EvaluationFormData {
  testSet: string
  batchSize: string
  workers: string
  device: 'cpu' | 'gpu' | 'mps'
  gpuIndex: string
}

const INITIAL_FORM: EvaluationFormData = {
  testSet: '',
  batchSize: '',
  workers: '',
  device: 'cpu',
  gpuIndex: '',
}

interface Props {
  onNavigate: Navigate
  onJobStarted?: () => void
}

export default function EvaluationForm({ onNavigate, onJobStarted }: Props) {
  const [options, setOptions] = useState<EvaluationOptions | null>(null)
  const [limits, setLimits] = useState<EvaluationLimits | null>(null)
  const [trainRuns, setTrainRuns] = useState<TrainRun[] | null>(null)
  const [selectedRunId, setSelectedRunId] = useState<number | null>(null)
  const [loadedSplits, setLoadedSplits] = useState<{ datasetId: number; splits: string[] } | null>(null)
  const [startedName, setStartedName] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  // Set when the options can't be loaded, e.g. 503 because no training worker is online.
  const [optionsError, setOptionsError] = useState<string | null>(null)
  const [form, setForm] = useState<EvaluationFormData>(INITIAL_FORM)

  useEffect(() => {
    getEvaluationOptions()
      .then(setOptions)
      .catch(err => {
        console.error(err)
        setOptionsError(errorDetail(err, 'Could not load the available devices.'))
      })
    getEvaluationLimits().then(setLimits).catch(console.error)
    getTrainRuns()
      .then(setTrainRuns)
      .catch(err => {
        console.error(err)
        setTrainRuns([])
      })
  }, [])

  const selectedRun = trainRuns?.find(r => r.id === selectedRunId) ?? null
  const datasetId = selectedRun?.dataset_id ?? null
  const splits = loadedSplits && loadedSplits.datasetId === datasetId ? loadedSplits.splits : []

  useEffect(() => {
    if (datasetId === null) return
    getDatasetSplits(datasetId)
      .then(s => setLoadedSplits({ datasetId, splits: s }))
      .catch(() => setLoadedSplits({ datasetId, splits: [] }))
  }, [datasetId])

  function handleChange(e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) {
    const { name, value } = e.target
    setForm(prev => ({ ...prev, [name]: value }))
    setFieldErrors(prev => {
      if (!prev[name]) return prev
      const next = { ...prev }
      delete next[name]
      return next
    })
  }

  function handleDeviceChange(device: 'cpu' | 'gpu' | 'mps') {
    setForm(prev => ({ ...prev, device, gpuIndex: '' }))
  }

  function handleSelectRun(id: number | null) {
    setSelectedRunId(id)
    setForm(prev => ({ ...prev, testSet: '' }))
    setFieldErrors(prev => {
      const next = { ...prev }
      delete next.trainRunId
      delete next.testSet
      return next
    })
  }

  async function handleSubmit(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault()

    // Client-side validation via Constraint Validation API
    const formEl = e.currentTarget
    const clientErrors: Record<string, string> = {}
    for (const el of Array.from(formEl.elements)) {
      if ((el instanceof HTMLInputElement || el instanceof HTMLSelectElement) && el.name && !el.validity.valid) {
        clientErrors[el.name] = el.validationMessage
      }
    }
    if (Object.keys(clientErrors).length > 0 || !selectedRun) {
      setFieldErrors(clientErrors)
      setSubmitError(null)
      formEl.querySelector<HTMLElement>(':invalid')?.focus()
      return
    }

    const payload = {
      testSet: form.testSet,
      trainRunId: selectedRun.id,
      batchSize: form.batchSize ? parseInt(form.batchSize) : undefined,
      workers: form.workers ? parseInt(form.workers) : undefined,
      device: form.device,
      gpuIndex: form.device === 'gpu' ? parseInt(form.gpuIndex) : null,
    }

    setSubmitError(null)
    setFieldErrors({})
    setStartedName(null)
    setSubmitting(true)
    try {
      await startEvaluation(payload)
      setStartedName(selectedRun.name)
      setForm(INITIAL_FORM)
      setSelectedRunId(null)
      onJobStarted?.()
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 429 || err.status === 503) {
          setSubmitError(errorDetail(err, 'Could not start evaluation. Please try again.'))
        } else if (err.status === 422) {
          try {
            const body = JSON.parse(err.message)
            if (Array.isArray(body?.detail)) {
              const errors: Record<string, string> = {}
              for (const d of body.detail as { loc: string[]; msg: string }[]) {
                const field = d.loc.at(-1)
                if (field) errors[String(field)] = d.msg
              }
              setFieldErrors(errors)
            } else {
              setSubmitError(errorDetail(err, 'Validation error. Please check your inputs.'))
            }
          } catch {
            setSubmitError('Validation error. Please check your inputs.')
          }
        } else {
          setSubmitError(errorDetail(err, 'Could not start evaluation. Please try again.'))
        }
      } else {
        setSubmitError('Could not start evaluation. Please try again.')
      }
    } finally {
      setSubmitting(false)
    }
  }

  const errorCount = Object.keys(fieldErrors).length

  return (
    <form className="train-layout" onSubmit={handleSubmit} noValidate>
      <div className="train-layout__main">
        {optionsError && <Alert tone="warn" title="Training worker unavailable">{optionsError}</Alert>}

        <FormSection step={1} title="Model & test data" description="Pick a successfully trained experiment and the split to score it on.">
          <div className="field-grid">
            <Field
              label="Experiment"
              htmlFor="trainRunId"
              error={fieldErrors.trainRunId}
              help={
                trainRuns && trainRuns.length === 0 ? (
                  <>No trained experiments yet. <button type="button" className="link-btn" onClick={() => onNavigate('training')}>Train one first</button>.</>
                ) : 'Only experiments that finished training are listed.'
              }
            >
              <select
                id="trainRunId"
                name="trainRunId"
                className="select"
                value={selectedRunId ?? ''}
                onChange={e => handleSelectRun(e.target.value ? Number(e.target.value) : null)}
                aria-invalid={!!fieldErrors.trainRunId}
                required
              >
                <option value="">{trainRuns === null ? 'Loading…' : 'Select an experiment'}</option>
                {(trainRuns ?? []).map(run => (
                  <option key={run.id} value={run.id}>{run.name}</option>
                ))}
              </select>
            </Field>

            <Field
              label="Test split"
              htmlFor="testSet"
              error={fieldErrors.testSet}
              help={selectedRun && selectedRun.dataset_id === null ? 'The dataset for this experiment is no longer available.' : undefined}
            >
              <select
                id="testSet"
                name="testSet"
                className="select"
                value={form.testSet}
                onChange={handleChange}
                disabled={!selectedRun}
                aria-invalid={!!fieldErrors.testSet}
                required
              >
                <option value="">{selectedRun ? 'Select a split' : 'Choose an experiment first'}</option>
                {splits.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </Field>
          </div>
        </FormSection>

        <EvalHyperparametersSection
          values={form}
          onChange={handleChange}
          onDeviceChange={handleDeviceChange}
          gpuIndexes={options?.gpuIndexes ?? []}
          cudaAvailable={options?.cudaAvailable ?? false}
          mpsAvailable={options?.mpsAvailable ?? false}
          limits={limits}
          fieldErrors={fieldErrors}
        />
      </div>

      <aside className="train-layout__aside">
        <div className="card card--pad summary-card">
          <p className="card__title">Evaluation summary</p>
          <dl className="summary-list">
            <div><dt>Experiment</dt><dd>{selectedRun?.name ?? <span className="faint">Not selected</span>}</dd></div>
            <div><dt>Test split</dt><dd>{form.testSet || <span className="faint">Not selected</span>}</dd></div>
            <div><dt>Device</dt><dd>{form.device === 'gpu' ? `GPU${form.gpuIndex !== '' ? ` ${form.gpuIndex}` : ''}` : form.device.toUpperCase()}</dd></div>
          </dl>
          <p className="field__help">Produces per-class precision, recall and F1, shown on the experiment page.</p>

          <button type="submit" className="btn btn--primary btn--lg summary-card__submit" disabled={submitting || !selectedRun || !form.testSet}>
            {submitting ? 'Starting…' : <><Icon name="play" size={14} /> Run evaluation</>}
          </button>

          {errorCount > 0 && !submitError && (
            <p className="field__error">Fix {errorCount} highlighted field{errorCount > 1 ? 's' : ''} to continue.</p>
          )}
          {submitError && <Alert tone="err">{submitError}</Alert>}
          {startedName && (
            <Alert tone="ok" title={`Evaluating “${startedName}”`} onDismiss={() => setStartedName(null)}>
              <button type="button" className="link-btn" onClick={() => onNavigate('activity-monitor')}>
                Follow it in the Activity Monitor
              </button>
            </Alert>
          )}
        </div>

        <WorkerCard
          loaded={options !== null || optionsError !== null}
          online={options !== null}
          cudaAvailable={options?.cudaAvailable ?? false}
          gpuCount={options?.gpuIndexes.length ?? 0}
          mpsAvailable={options?.mpsAvailable ?? false}
        />
      </aside>
    </form>
  )
}
