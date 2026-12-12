import React, { useState, useEffect } from 'react'
import DataConfigSection from './DataConfigSection'
import ModelSettingsSection from './ModelSettingsSection'
import HyperparametersSection from './HyperparametersSection'
import { startTraining, getTrainingOptions, getTrainingLimits, type TrainingOptions, type TrainingLimits } from '../../services/trainingService'
import { getDatasets, type Dataset } from '../../services/datasetService'
import { ApiError, errorDetail } from '../../api/client'
import { backboneLabel, poolingLabel } from '../../utils/models'
import type { Navigate } from '../../types/navigation'
import Icon from '../ui/Icon'
import { Alert } from '../ui/ui'
import WorkerCard from '../WorkerCard'
import './TrainingForm.css'

export interface TrainingFormData {
  // Data config
  experimentName: string
  description: string
  datasetId: number | null
  trainingSet: string
  validationSet: string
  samplingRate: string
  segmentDuration: string
  // Model settings
  backbone: string
  poolingMethod: string
  pretrained: boolean
  freezeBackbone: boolean
  checkpoint: string
  // Hyperparameters
  epochs: string
  patience: string
  learningRate: string
  workers: string
  batchSize: string
  device: 'cpu' | 'gpu' | 'mps'
  gpuIndex: string
}

const INITIAL_FORM: TrainingFormData = {
  experimentName: '',
  description: '',
  datasetId: null,
  trainingSet: '',
  validationSet: '',
  samplingRate: '',
  segmentDuration: '',
  backbone: 'beats',
  // The backend's default; keeps what the select shows in sync with what is sent.
  poolingMethod: 'gap',
  pretrained: true,
  freezeBackbone: false,
  checkpoint: '',
  epochs: '',
  patience: '',
  learningRate: '',
  workers: '',
  batchSize: '',
  device: 'cpu',
  gpuIndex: '',
}

interface Props {
  onNavigate: Navigate
  onJobStarted?: () => void
}

export default function TrainingForm({ onNavigate, onJobStarted }: Props) {
  const [options, setOptions] = useState<TrainingOptions | null>(null)
  const [limits, setLimits] = useState<TrainingLimits | null>(null)
  const [datasets, setDatasets] = useState<Dataset[]>([])
  const [startedName, setStartedName] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  // Set when the options can't be loaded, e.g. 503 because no training worker is online.
  const [optionsError, setOptionsError] = useState<string | null>(null)
  const [form, setForm] = useState<TrainingFormData>(INITIAL_FORM)

  useEffect(() => {
    getTrainingOptions()
      .then(setOptions)
      .catch(err => {
        console.error(err)
        setOptionsError(errorDetail(err, 'Could not load the available models and devices.'))
      })
    getTrainingLimits().then(setLimits).catch(console.error)
    getDatasets().then(setDatasets).catch(console.error)
  }, [])

  function handleChange(e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) {
    const { name, value } = e.target
    setForm(prev => ({ ...prev, [name]: value }))
    setFieldErrors(prev => {
      if (!prev[name]) return prev
      const next = { ...prev }
      delete next[name]
      return next
    })
  }

  function handleToggle(name: keyof TrainingFormData, value: boolean) {
    setForm(prev => ({ ...prev, [name]: value }))
  }

  function handleDeviceChange(device: 'cpu' | 'gpu' | 'mps') {
    setForm(prev => ({ ...prev, device, gpuIndex: '' }))
  }

  function handleDatasetChange(id: number | null) {
    setForm(prev => ({ ...prev, datasetId: id, trainingSet: '', validationSet: '' }))
    setFieldErrors(prev => {
      const next = { ...prev }
      delete next['datasetId']
      delete next['trainingSet']
      return next
    })
  }

  async function handleSubmit(e: React.SyntheticEvent<HTMLFormElement>) {
    e.preventDefault()

    // Client-side validation via Constraint Validation API
    const formEl = e.currentTarget
    const clientErrors: Record<string, string> = {}
    for (const el of Array.from(formEl.elements)) {
      if (
        (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) &&
        el.name &&
        !el.validity.valid
      ) {
        clientErrors[el.name] = el.validationMessage
      }
    }
    if (Object.keys(clientErrors).length > 0) {
      setFieldErrors(clientErrors)
      setSubmitError(null)
      // Bring the first invalid field into view.
      formEl.querySelector<HTMLElement>(':invalid')?.focus()
      return
    }

    const payload = {
      experimentName: form.experimentName,
      description: form.description || null,
      datasetId: form.datasetId,
      trainingSet: form.trainingSet,
      validationSet: form.validationSet || null,
      samplingRate: form.samplingRate ? parseInt(form.samplingRate) : undefined,
      segmentDuration: form.segmentDuration ? parseFloat(form.segmentDuration) : null,
      backbone: form.backbone,
      pooling: form.poolingMethod || null,
      pretrained: form.pretrained,
      freezeBackbone: form.freezeBackbone,
      checkpoint: form.checkpoint || null,
      epochs: form.epochs ? parseInt(form.epochs) : undefined,
      patience: form.patience ? parseInt(form.patience) : undefined,
      learningRate: form.learningRate ? parseFloat(form.learningRate) : undefined,
      workers: form.workers ? parseInt(form.workers) : undefined,
      batchSize: form.batchSize ? parseInt(form.batchSize) : undefined,
      device: form.device,
      gpuIndex: form.device === 'gpu' ? parseInt(form.gpuIndex) : null,
    }

    setSubmitError(null)
    setFieldErrors({})
    setStartedName(null)
    setSubmitting(true)
    try {
      await startTraining(payload)
      setStartedName(form.experimentName)
      setForm(INITIAL_FORM)
      onJobStarted?.()
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 429 || err.status === 503) {
          setSubmitError(errorDetail(err, 'Could not start training. Please try again.'))
        } else if (err.status === 409) {
          setFieldErrors({ experimentName: errorDetail(err, 'An experiment with this name already exists.') })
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
              setSubmitError('Validation error. Please check your inputs.')
            }
          } catch {
            setSubmitError('Validation error. Please check your inputs.')
          }
        } else {
          setSubmitError('Could not start training. Please try again.')
        }
      } else {
        setSubmitError('Could not start training. Please try again.')
      }
    } finally {
      setSubmitting(false)
    }
  }

  const dataset = datasets.find(d => d.id === form.datasetId)
  const errorCount = Object.keys(fieldErrors).length

  return (
    <form className="train-layout" onSubmit={handleSubmit} noValidate>
      <div className="train-layout__main">
        {optionsError && <Alert tone="warn" title="Training worker unavailable">{optionsError}</Alert>}
        <DataConfigSection values={form} onChange={handleChange} onDatasetChange={handleDatasetChange} datasets={datasets} limits={limits} fieldErrors={fieldErrors} onNavigate={onNavigate} />
        <ModelSettingsSection values={form} onChange={handleChange} onToggle={handleToggle} backbones={options?.backbones ?? []} poolingMethods={options?.poolingMethods ?? []} fieldErrors={fieldErrors} />
        <HyperparametersSection values={form} onChange={handleChange} onDeviceChange={handleDeviceChange} gpuIndexes={options?.gpuIndexes ?? []} cudaAvailable={options?.cudaAvailable ?? false} mpsAvailable={options?.mpsAvailable ?? false} limits={limits} fieldErrors={fieldErrors} />
      </div>

      <aside className="train-layout__aside">
        <div className="card card--pad summary-card">
          <p className="card__title">Run summary</p>
          <dl className="summary-list">
            <div><dt>Experiment</dt><dd>{form.experimentName || <span className="faint">Unnamed</span>}</dd></div>
            <div><dt>Dataset</dt><dd>{dataset?.name ?? <span className="faint">Not selected</span>}</dd></div>
            <div><dt>Model</dt><dd>{backboneLabel(form.backbone)} · {poolingLabel(form.poolingMethod)}</dd></div>
            <div><dt>Weights</dt><dd>{form.pretrained ? 'Pretrained' : 'From scratch'}{form.freezeBackbone ? ', frozen' : ''}</dd></div>
            <div><dt>Device</dt><dd>{form.device === 'gpu' ? `GPU${form.gpuIndex !== '' ? ` ${form.gpuIndex}` : ''}` : form.device.toUpperCase()}</dd></div>
          </dl>

          <button type="submit" className="btn btn--primary btn--lg summary-card__submit" disabled={submitting}>
            {submitting ? 'Starting…' : <><Icon name="play" size={14} /> Start training</>}
          </button>

          {errorCount > 0 && !submitError && (
            <p className="field__error">Fix {errorCount} highlighted field{errorCount > 1 ? 's' : ''} to continue.</p>
          )}
          {submitError && <Alert tone="err">{submitError}</Alert>}
          {startedName && (
            <Alert tone="ok" title={`“${startedName}” is training`} onDismiss={() => setStartedName(null)}>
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
