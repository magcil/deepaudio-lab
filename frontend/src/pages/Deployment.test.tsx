import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { createBundle } from '../services/deploymentService'
import { getRuns } from '../services/runService'
import { makeRun, makeTask } from '../test/fixtures'
import Deployment from './Deployment'

vi.mock('../services/runService', () => ({ getRuns: vi.fn() }))
vi.mock('../services/deploymentService', () => ({ createBundle: vi.fn(), downloadBundle: vi.fn() }))

const runs = [
  makeRun({ id: 1, name: 'ready-to-deploy' }),
  makeRun({ id: 2, name: 'already-bundled', deploy_name: 'v1', deploy_artifact_key: 'run_2/v1.zip' }),
  makeRun({ id: 3, name: 'training-failed', training_status: 'Failed' }),
  makeRun({ id: 4, name: 'being-packaged' }),
]
const packaging = makeTask({ run_id: 4, task_type: 'deployment', experiment_name: 'being-packaged', info: { step: 'Copying weights', progress: 40 } })

async function renderPage(onJobStarted = vi.fn()) {
  vi.mocked(getRuns).mockResolvedValue(runs)
  render(<Deployment tasks={[packaging]} onNavigate={vi.fn()} onJobStarted={onJobStarted} />)
  await screen.findByRole('cell', { name: 'already-bundled' })
  return onJobStarted
}

describe('Deployment', () => {
  it('only offers runs that can still be packaged', async () => {
    await renderPage()

    const options = within(screen.getByLabelText('Experiment')).getAllByRole('option').map(o => o.textContent)
    expect(options).toEqual(['Select a trained experiment', 'ready-to-deploy'])
  })

  it('lists ready bundles for download and shows live packaging progress', async () => {
    await renderPage()

    const bundledRow = screen.getByRole('cell', { name: 'already-bundled' }).closest('tr')!
    expect(within(bundledRow).getByRole('button', { name: /Download/ })).toBeInTheDocument()

    const packagingRow = screen.getByRole('cell', { name: 'being-packaged' }).closest('tr')!
    expect(within(packagingRow).getByText('Copying weights')).toBeInTheDocument()
    expect(within(packagingRow).queryByRole('button', { name: /Download/ })).toBeNull()
  })

  it('creates a bundle and confirms it started', async () => {
    vi.mocked(createBundle).mockResolvedValue({ task_id: 'new' })
    const onJobStarted = await renderPage()
    const user = userEvent.setup()

    await user.selectOptions(screen.getByLabelText('Experiment'), '1')
    await user.type(screen.getByLabelText('Bundle name'), 'urban-v1')
    await user.click(screen.getByRole('button', { name: /Create bundle/ }))

    expect(createBundle).toHaveBeenCalledWith(1, 'urban-v1')
    expect(await screen.findByText(/Packaging “urban-v1”/)).toBeInTheDocument()
    expect(onJobStarted).toHaveBeenCalled()
  })

  it('keeps the create button disabled until a run and name are chosen', async () => {
    await renderPage()

    expect(screen.getByRole('button', { name: /Create bundle/ })).toBeDisabled()
  })
})
