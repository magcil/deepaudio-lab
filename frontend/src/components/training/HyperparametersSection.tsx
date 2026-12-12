import type { TrainingFormData } from './TrainingForm'
import type { TrainingLimits } from '../../services/trainingService'
import { Alert, DeviceSelector, Field, FormSection } from '../ui/ui'

interface Props {
  values: Pick<TrainingFormData, 'epochs' | 'patience' | 'learningRate' | 'workers' | 'batchSize' | 'device' | 'gpuIndex'>
  onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => void
  onDeviceChange: (device: 'cpu' | 'gpu' | 'mps') => void
  gpuIndexes: number[]
  cudaAvailable: boolean
  mpsAvailable: boolean
  limits: TrainingLimits | null
  fieldErrors: Record<string, string>
}

export default function HyperparametersSection({ values, onChange, onDeviceChange, gpuIndexes, cudaAvailable, mpsAvailable, limits, fieldErrors }: Props) {
  const deviceUnavailableMessage =
    values.device === 'gpu' && !cudaAvailable
      ? 'No CUDA GPU detected on the worker. Training will fall back to CPU.'
      : values.device === 'mps' && !mpsAvailable
      ? 'MPS is not available on the worker. Training will fall back to CPU.'
      : null

  return (
    <FormSection step={3} title="Training" description="Optimisation settings and the hardware to run on.">
      <div className="field-grid field-grid--3">
        <Field label="Epochs" tag={limits ? `max ${limits.max_epochs}` : undefined} htmlFor="epochs" error={fieldErrors.epochs}>
          <input id="epochs" name="epochs" className="input" type="number" placeholder="e.g. 50" min={1} max={limits?.max_epochs} step={1}
            value={values.epochs} onChange={onChange} aria-invalid={!!fieldErrors.epochs} required />
        </Field>

        <Field label="Patience" htmlFor="patience" error={fieldErrors.patience} help="Epochs without improvement before stopping.">
          <input id="patience" name="patience" className="input" type="number" placeholder="e.g. 10" min={1} step={1}
            value={values.patience} onChange={onChange} aria-invalid={!!fieldErrors.patience} required />
        </Field>

        <Field label="Learning rate" htmlFor="learningRate" error={fieldErrors.learningRate}>
          <input id="learningRate" name="learningRate" className="input" type="number" placeholder="e.g. 0.001" min={0} step={0.0001}
            value={values.learningRate} onChange={onChange} aria-invalid={!!fieldErrors.learningRate} required />
        </Field>

        <Field label="Batch size" tag={limits ? `max ${limits.max_batch_size}` : undefined} htmlFor="batchSize" error={fieldErrors.batchSize}>
          <input id="batchSize" name="batchSize" className="input" type="number" placeholder="e.g. 32" min={1} max={limits?.max_batch_size} step={1}
            value={values.batchSize} onChange={onChange} aria-invalid={!!fieldErrors.batchSize} required />
        </Field>

        <Field label="Data workers" tag={limits ? `max ${limits.max_num_workers}` : undefined} htmlFor="workers" error={fieldErrors.workers}>
          <input id="workers" name="workers" className="input" type="number" placeholder={limits ? `1 – ${limits.max_num_workers}` : '1'} min={1}
            max={limits?.max_num_workers} step={1} value={values.workers} onChange={onChange} aria-invalid={!!fieldErrors.workers} required />
        </Field>

        <Field label="Device">
          <DeviceSelector value={values.device} onChange={onDeviceChange} cudaAvailable={cudaAvailable} mpsAvailable={mpsAvailable} />
        </Field>

        {values.device === 'gpu' && (
          <Field label="GPU" htmlFor="gpuIndex" error={fieldErrors.gpuIndex}>
            <select id="gpuIndex" name="gpuIndex" className="select" value={values.gpuIndex} onChange={onChange} aria-invalid={!!fieldErrors.gpuIndex} required>
              <option value="" disabled>Select GPU</option>
              {gpuIndexes.map(i => <option key={i} value={i}>GPU {i}</option>)}
            </select>
          </Field>
        )}

        {deviceUnavailableMessage && (
          <div className="span-3"><Alert tone="warn">{deviceUnavailableMessage}</Alert></div>
        )}
      </div>
    </FormSection>
  )
}
