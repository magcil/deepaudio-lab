import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getDatasets, getDatasetSplits } from '../../services/datasetService'
import { getTrainingLimits, getTrainingOptions, startTraining } from '../../services/trainingService'
import TrainingForm from './TrainingForm'

vi.mock('../../services/trainingService', () => ({
  getTrainingOptions: vi.fn(),
  getTrainingLimits: vi.fn(),
  startTraining: vi.fn(),
}))
vi.mock('../../services/datasetService', () => ({ getDatasets: vi.fn(), getDatasetSplits: vi.fn() }))

beforeEach(() => {
  vi.mocked(getTrainingOptions).mockResolvedValue({
    backbones: ['beats', 'passt'],
    poolingMethods: ['gap', 'simpool'],
    gpuIndexes: [0],
    cudaAvailable: true,
    mpsAvailable: false,
  })
  vi.mocked(getTrainingLimits).mockResolvedValue({ max_segment_duration: 5, max_epochs: 80, max_batch_size: 128, max_num_workers: 8 })
  vi.mocked(getDatasets).mockResolvedValue([
    { id: 1, name: 'gtzan', description: '', s3_prefix: 'u/1/', status: 'ready', size_bytes: 1000, num_files: 10, created_at: '2026-12-01T00:00:00Z' },
    { id: 2, name: 'half-uploaded', description: '', s3_prefix: 'u/2/', status: 'uploading', size_bytes: null, num_files: null, created_at: '2026-12-01T00:00:00Z' },
  ])
  vi.mocked(getDatasetSplits).mockResolvedValue(['train', 'validation', 'test'])
  vi.mocked(startTraining).mockResolvedValue({ task_id: 'task-1' })
})

async function renderForm() {
  const onJobStarted = vi.fn()
  render(<TrainingForm onNavigate={vi.fn()} onJobStarted={onJobStarted} />)
  await screen.findByRole('option', { name: 'gtzan' })
  return onJobStarted
}

describe('TrainingForm', () => {
  it('only offers datasets that finished uploading', async () => {
    await renderForm()

    expect(screen.queryByRole('option', { name: 'half-uploaded' })).toBeNull()
  })

  it('blocks submission and highlights missing fields', async () => {
    await renderForm()

    await userEvent.click(screen.getByRole('button', { name: /Start training/ }))

    expect(screen.getByText(/highlighted fields? to continue/)).toBeInTheDocument()
    expect(screen.getByLabelText('Experiment name')).toHaveAttribute('aria-invalid', 'true')
    expect(startTraining).not.toHaveBeenCalled()
  })

  it('sends the configured job and confirms it started', async () => {
    const onJobStarted = await renderForm()
    const user = userEvent.setup()

    await user.type(screen.getByLabelText('Experiment name'), 'gtzan-beats')
    await user.selectOptions(screen.getByLabelText('Dataset'), '1')
    await within(screen.getByLabelText('Training split')).findByRole('option', { name: 'train' })
    await user.selectOptions(screen.getByLabelText('Training split'), 'train')
    await user.type(screen.getByLabelText('Sampling rate (Hz)'), '16000')
    await user.type(screen.getByLabelText(/Segment duration/), '2')
    await user.type(screen.getByLabelText('Checkpoint name'), 'gtzan_beats')
    await user.type(screen.getByLabelText(/^Epochs/), '20')
    await user.type(screen.getByLabelText('Patience'), '5')
    await user.type(screen.getByLabelText('Learning rate'), '0.001')
    await user.type(screen.getByLabelText(/^Batch size/), '32')
    await user.type(screen.getByLabelText(/^Data workers/), '4')
    await user.click(screen.getByRole('button', { name: /Start training/ }))

    expect(startTraining).toHaveBeenCalledWith(
      expect.objectContaining({
        experimentName: 'gtzan-beats',
        datasetId: 1,
        trainingSet: 'train',
        validationSet: null,
        samplingRate: 16000,
        segmentDuration: 2,
        backbone: 'beats',
        pooling: 'gap',
        pretrained: true,
        freezeBackbone: false,
        epochs: 20,
        batchSize: 32,
        workers: 4,
        device: 'cpu',
        gpuIndex: null,
      }),
    )
    expect(await screen.findByText(/“gtzan-beats” is training/)).toBeInTheDocument()
    expect(onJobStarted).toHaveBeenCalled()
  })

  it('shows the backend message when the user is at their job limit', async () => {
    const { ApiError } = await import('../../api/client')
    vi.mocked(startTraining).mockRejectedValue(
      new ApiError(429, JSON.stringify({ detail: 'You already have 1 training job running (limit 1).' })),
    )
    await renderForm()
    const user = userEvent.setup()

    await user.type(screen.getByLabelText('Experiment name'), 'x')
    await user.selectOptions(screen.getByLabelText('Dataset'), '1')
    await within(screen.getByLabelText('Training split')).findByRole('option', { name: 'train' })
    await user.selectOptions(screen.getByLabelText('Training split'), 'train')
    for (const [label, value] of [
      ['Sampling rate (Hz)', '16000'], [/Segment duration/, '2'], ['Checkpoint name', 'c'], [/^Epochs/, '1'],
      ['Patience', '1'], ['Learning rate', '0.1'], [/^Batch size/, '1'], [/^Data workers/, '1'],
    ] as const) {
      await user.type(screen.getByLabelText(label), value)
    }
    await user.click(screen.getByRole('button', { name: /Start training/ }))

    expect(await screen.findByText(/limit 1/)).toBeInTheDocument()
  })
})
