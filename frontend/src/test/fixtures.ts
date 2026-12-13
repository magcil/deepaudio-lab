import type { ActiveTask } from '../services/taskService'
import type { Run } from '../services/runService'

export function makeTask(overrides: Partial<ActiveTask> = {}): ActiveTask {
  return {
    task_id: 't1',
    run_id: 1,
    experiment_name: 'demo',
    task_type: 'train',
    created_at: '2026-12-12T10:00:00Z',
    state: 'PROGRESS',
    info: { epoch: 3, total_epochs: 10, progress: 30 },
    ...overrides,
  }
}

export function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: 1,
    name: 'run',
    description: null,
    task_type: 'train',
    created_at: '2026-12-12T10:00:00Z',
    has_evaluation: false,
    training_status: 'Successful',
    deploy_name: null,
    deploy_artifact_key: null,
    ...overrides,
  }
}
