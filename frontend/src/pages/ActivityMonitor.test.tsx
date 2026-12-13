import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { ActiveTasksState } from '../hooks/useActiveTasks'
import { makeTask } from '../test/fixtures'
import ActivityMonitor from './ActivityMonitor'

function activity(overrides: Partial<ActiveTasksState> = {}): ActiveTasksState {
  return {
    tasks: [],
    finished: [],
    lastUpdated: Date.now(),
    error: null,
    loaded: true,
    transport: 'stream',
    refresh: vi.fn(async () => {}),
    dismissFinished: vi.fn(),
    ...overrides,
  }
}

function renderMonitor(state: ActiveTasksState, onSelectExperiment = vi.fn()) {
  render(
    <ActivityMonitor
      activity={state}
      paused={state.transport === 'paused'}
      onTogglePause={vi.fn()}
      onSelectExperiment={onSelectExperiment}
      onNavigate={vi.fn()}
    />,
  )
  return onSelectExperiment
}

const cardMeta = () => Array.from(document.querySelectorAll('.job-card__meta')).map(el => el.textContent)

describe('ActivityMonitor', () => {
  it('labels training, evaluation and packaging jobs', () => {
    renderMonitor(
      activity({
        tasks: [
          makeTask({ task_id: 'a', experiment_name: 'train-job' }),
          makeTask({ task_id: 'b', experiment_name: 'eval-job', task_type: 'evaluation', info: { current_batch: 5, total_batches: 10, progress: 50 } }),
          makeTask({ task_id: 'c', experiment_name: 'pack-job', task_type: 'deployment', info: { step: 'Zipping', progress: 80 } }),
        ],
      }),
    )

    const labels = cardMeta().map(text => text?.split(' · ')[0])
    expect(labels.sort()).toEqual(['Evaluation', 'Packaging', 'Training'])
    expect(screen.getByText('Batch 5 / 10')).toBeInTheDocument()
    expect(screen.getByText('Zipping')).toBeInTheDocument()
  })

  it('shows training metrics and flags a new best validation loss', () => {
    renderMonitor(
      activity({
        tasks: [makeTask({ info: { epoch: 4, total_epochs: 10, progress: 40, train_loss: 0.3, val_loss: 0.25, best_val_loss: 0.25, current_patience: 0, total_patience: 5 } })],
      }),
    )

    expect(screen.getByText('Epoch 4 / 10')).toBeInTheDocument()
    expect(screen.getAllByText('0.2500')).toHaveLength(2)
    expect(screen.getByText('best')).toBeInTheDocument()
  })

  it('separates queued and failed jobs and shows the failure reason', () => {
    renderMonitor(
      activity({
        tasks: [
          makeTask({ task_id: 'q', experiment_name: 'queued-job', state: 'PENDING', info: null }),
          makeTask({ task_id: 'f', experiment_name: 'failed-job', state: 'FAILURE', info: { error: 'CUDA out of memory' } }),
        ],
      }),
    )

    expect(screen.getByText('Waiting for a worker')).toBeInTheDocument()
    const failedSection = screen.getByText(/Failed in the last 24 hours/).closest('section')!
    expect(within(failedSection).getByText('CUDA out of memory')).toBeInTheDocument()
  })

  it('opens the experiment when a job name is clicked', async () => {
    const onSelect = renderMonitor(activity({ tasks: [makeTask({ run_id: 42, experiment_name: 'click-me' })] }))

    await userEvent.click(screen.getByRole('button', { name: 'click-me' }))

    expect(onSelect).toHaveBeenCalledWith(42)
  })

  it('lists jobs that finished this session with a link to the results', () => {
    renderMonitor(activity({ finished: [{ task: makeTask({ experiment_name: 'done-job' }), finishedAt: Date.now() }] }))

    expect(screen.getByText('done-job')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /View results/ })).toBeInTheDocument()
  })

  it.each([
    ['stream', /Live/, /streaming/],
    ['polling', /Polling/, /updated/],
    ['paused', /Paused/, null],
  ] as const)('indicates the %s connection state', (transport, label, detail) => {
    renderMonitor(activity({ transport }))

    const badge = document.querySelector('.page-header__actions .badge')!
    expect(badge.textContent).toMatch(label)
    if (detail) expect(badge.textContent).toMatch(detail)
  })

  it('offers next steps when nothing is running', () => {
    renderMonitor(activity())

    expect(screen.getByText('No jobs running')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /New training/ })).toBeInTheDocument()
  })
})
