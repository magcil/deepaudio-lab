import { describe, expect, it } from 'vitest'
import { makeTask } from '../test/fixtures'
import { isActive, isFailed, TASK_KIND_LABEL, taskInfo, tasksSignature, taskStepLabel } from './tasks'

describe('taskStepLabel', () => {
  it('describes training progress by epoch', () => {
    expect(taskStepLabel(makeTask({ info: { epoch: 12, total_epochs: 40 } }))).toBe('Epoch 12 / 40')
  })

  it('describes evaluation progress by batch', () => {
    const task = makeTask({ task_type: 'evaluation', info: { current_batch: 37, total_batches: 62 } })
    expect(taskStepLabel(task)).toBe('Batch 37 / 62')
  })

  it('uses the worker-reported step for packaging', () => {
    const task = makeTask({ task_type: 'deployment', info: { step: 'Zipping bundle', progress: 80 } })
    expect(taskStepLabel(task)).toBe('Zipping bundle')
  })

  it('explains queued and failed states', () => {
    expect(taskStepLabel(makeTask({ state: 'PENDING', info: null }))).toBe('Waiting for a worker')
    expect(taskStepLabel(makeTask({ state: 'FAILURE', info: { error: 'boom' } }))).toBe('Failed')
  })

  it('falls back to "Starting" before the first progress report', () => {
    expect(taskStepLabel(makeTask({ state: 'STARTED', info: { pid: 12 } }))).toBe('Starting')
  })
})

describe('task kinds', () => {
  it('labels every task type the API returns', () => {
    // Must match backend TaskType values ("train", "evaluation") plus "deployment".
    expect(TASK_KIND_LABEL.train).toBe('Training')
    expect(TASK_KIND_LABEL.evaluation).toBe('Evaluation')
    expect(TASK_KIND_LABEL.deployment).toBe('Packaging')
  })
})

describe('taskInfo', () => {
  it('only exposes values of the expected type', () => {
    const info = taskInfo(makeTask({ info: { epoch: '3', train_loss: 0.4, step: 7 } }))
    expect(info.epoch).toBeUndefined()
    expect(info.trainLoss).toBe(0.4)
    expect(info.step).toBeUndefined()
  })

  it('handles a null payload', () => {
    expect(taskInfo(makeTask({ info: null })).progress).toBeUndefined()
  })
})

describe('state helpers', () => {
  it('classifies states', () => {
    expect(isActive(makeTask({ state: 'PENDING' }))).toBe(true)
    expect(isActive(makeTask({ state: 'FAILURE' }))).toBe(false)
    expect(isFailed(makeTask({ state: 'FAILURE' }))).toBe(true)
  })

  it('changes signature when progress changes but not when order changes', () => {
    const a = makeTask({ task_id: 'a' })
    const b = makeTask({ task_id: 'b' })
    expect(tasksSignature([a, b])).toBe(tasksSignature([b, a]))
    expect(tasksSignature([a])).not.toBe(tasksSignature([makeTask({ task_id: 'a', info: { epoch: 4 } })]))
  })
})
