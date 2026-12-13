import { useState, useEffect } from 'react'
import type { TrainingFormData } from './TrainingForm'
import type { Dataset } from '../../services/datasetService'
import type { TrainingLimits } from '../../services/trainingService'
import { getDatasetSplits } from '../../services/datasetService'
import { formatBytes } from '../../utils/format'
import type { Navigate } from '../../types/navigation'
import { Field, FormSection } from '../ui/ui'

interface Props {
  values: Pick<TrainingFormData, 'experimentName' | 'description' | 'datasetId' | 'trainingSet' | 'validationSet' | 'samplingRate' | 'segmentDuration'>
  onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => void
  onDatasetChange: (id: number | null) => void
  datasets: Dataset[]
  limits: TrainingLimits | null
  fieldErrors: Record<string, string>
  onNavigate: Navigate
}

export default function DataConfigSection({ values, onChange, onDatasetChange, datasets, limits, fieldErrors, onNavigate }: Props) {
  // Splits are cached per dataset id; anything else is treated as "no splits yet".
  const [loadedSplits, setLoadedSplits] = useState<{ id: number; splits: string[] } | null>(null)
  const splits = loadedSplits && loadedSplits.id === values.datasetId ? loadedSplits.splits : []

  useEffect(() => {
    const id = values.datasetId
    if (id === null) return
    getDatasetSplits(id)
      .then(s => setLoadedSplits({ id, splits: s }))
      .catch(() => setLoadedSplits({ id, splits: [] }))
  }, [values.datasetId])

  const ready = datasets.filter(ds => ds.status === 'ready')
  const selected = ready.find(ds => ds.id === values.datasetId)

  return (
    <FormSection step={1} title="Data" description="Name the experiment and choose which audio to learn from.">
      <div className="field-grid">
        <Field label="Experiment name" htmlFor="experimentName" error={fieldErrors.experimentName} className="span-2">
          <input
            id="experimentName"
            name="experimentName"
            className="input"
            type="text"
            placeholder="e.g. gtzan-beats-gap-v1"
            value={values.experimentName}
            onChange={onChange}
            aria-invalid={!!fieldErrors.experimentName}
            required
          />
        </Field>

        <Field label="Description" tag="optional" htmlFor="description" error={fieldErrors.description} className="span-2">
          <textarea
            id="description"
            name="description"
            className="textarea"
            placeholder="What are you testing with this run?"
            value={values.description}
            onChange={onChange}
            rows={2}
            maxLength={500}
          />
        </Field>

        <Field
          label="Dataset"
          htmlFor="datasetId"
          error={fieldErrors.datasetId}
          className="span-2"
          help={
            ready.length === 0 ? (
              <>No ready datasets yet. <button type="button" className="link-btn" onClick={() => onNavigate('datasets')}>Upload one first</button>.</>
            ) : selected ? (
              `${selected.num_files ?? '?'} files · ${formatBytes(selected.size_bytes)}`
            ) : undefined
          }
        >
          <select
            id="datasetId"
            name="datasetId"
            className="select"
            value={values.datasetId ?? ''}
            onChange={e => onDatasetChange(e.target.value ? Number(e.target.value) : null)}
            aria-invalid={!!fieldErrors.datasetId}
            required
          >
            <option value="">Select a dataset</option>
            {ready.map(ds => (
              <option key={ds.id} value={ds.id}>{ds.name}</option>
            ))}
          </select>
        </Field>

        {values.datasetId !== null && (
          <>
            <Field label="Training split" htmlFor="trainingSet" error={fieldErrors.trainingSet}>
              <select
                id="trainingSet"
                name="trainingSet"
                className="select"
                value={values.trainingSet}
                onChange={onChange}
                aria-invalid={!!fieldErrors.trainingSet}
                required
              >
                <option value="">Select a split</option>
                {splits.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </Field>

            <Field
              label="Validation split"
              tag="optional"
              htmlFor="validationSet"
              help={values.validationSet ? undefined : 'None holds out 20% of the training split.'}
            >
              <select id="validationSet" name="validationSet" className="select" value={values.validationSet} onChange={onChange}>
                <option value="">None (auto 80 / 20)</option>
                {splits.filter(s => s !== values.trainingSet).map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </Field>
          </>
        )}

        <Field label="Sampling rate (Hz)" htmlFor="samplingRate" error={fieldErrors.samplingRate} help="All audio is resampled to this rate for training and inference.">
          <input
            id="samplingRate"
            name="samplingRate"
            className="input"
            type="number"
            placeholder="e.g. 16000"
            min={1}
            max={44100}
            step={1}
            value={values.samplingRate}
            onChange={onChange}
            aria-invalid={!!fieldErrors.samplingRate}
            required
          />
        </Field>

        <Field
          label="Segment duration (s)"
          tag={limits ? `max ${limits.max_segment_duration}s` : undefined}
          htmlFor="segmentDuration"
          error={fieldErrors.segmentDuration}
          help="Clips are cut into segments of this length."
        >
          <input
            id="segmentDuration"
            name="segmentDuration"
            className="input"
            type="number"
            placeholder="e.g. 2"
            min={0.01}
            max={limits?.max_segment_duration}
            step={0.01}
            value={values.segmentDuration}
            onChange={onChange}
            aria-invalid={!!fieldErrors.segmentDuration}
            required
          />
        </Field>
      </div>
    </FormSection>
  )
}
