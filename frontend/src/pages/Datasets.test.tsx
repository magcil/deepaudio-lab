import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api/client'
import {
  confirmDataset,
  getDatasets,
  getPresignedUrls,
  getStorageLimits,
  markDatasetError,
  uploadFileToPresignedUrl,
} from '../services/datasetService'
import Datasets from './Datasets'

vi.mock('../services/datasetService', () => ({
  getDatasets: vi.fn(),
  getStorageLimits: vi.fn(),
  getPresignedUrls: vi.fn(),
  uploadFileToPresignedUrl: vi.fn(),
  confirmDataset: vi.fn(),
  markDatasetError: vi.fn(),
  deleteDataset: vi.fn(),
}))

/** A File as the browser produces it when a folder is picked (with webkitRelativePath). */
function folderFile(path: string, bytes: number): File {
  const file = new File([new Uint8Array(bytes)], path.split('/').at(-1)!)
  Object.defineProperty(file, 'webkitRelativePath', { value: path })
  return file
}

async function pickFolder(files: File[]) {
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: /Upload dataset/ }))
  await user.type(screen.getByLabelText('Name'), 'gtzan')
  await user.click(screen.getByRole('button', { name: /Choose folder/ }))
  const input = document.querySelector<HTMLInputElement>('input[type=file]')!
  fireEvent.change(input, { target: { files } })
}

beforeEach(() => {
  vi.mocked(getDatasets).mockResolvedValue([])
  vi.mocked(getStorageLimits).mockResolvedValue({ user_space_limit: 10_737_418_240 })
  vi.mocked(uploadFileToPresignedUrl).mockResolvedValue()
  vi.mocked(markDatasetError).mockResolvedValue()
})

describe('Datasets upload', () => {
  it('declares each .wav file with its size, uploads it, then confirms without sizes', async () => {
    vi.mocked(getPresignedUrls).mockResolvedValue({
      dataset_id: '7',
      urls: [
        { path: 'gtzan/train/dog/a.wav', key: 'u/7/train/dog/a.wav', url: 'https://s3/a' },
        { path: 'gtzan/train/cat/b.wav', key: 'u/7/train/cat/b.wav', url: 'https://s3/b' },
      ],
    })
    vi.mocked(confirmDataset).mockResolvedValue({} as never)
    render(<Datasets onNavigate={vi.fn()} />)

    await pickFolder([
      folderFile('gtzan/train/dog/a.wav', 10),
      folderFile('gtzan/train/cat/b.wav', 25),
      folderFile('gtzan/.DS_Store', 3),
    ])

    await waitFor(() => expect(confirmDataset).toHaveBeenCalledWith('7'))
    expect(getPresignedUrls).toHaveBeenCalledWith(
      [
        { path: 'gtzan/train/dog/a.wav', size: 10 },
        { path: 'gtzan/train/cat/b.wav', size: 25 },
      ],
      'gtzan',
      '',
    )
    expect(uploadFileToPresignedUrl).toHaveBeenCalledTimes(2)
    // Shown once the progress bar's 1.2 s completion hold ends.
    expect(await screen.findByText(/“gtzan” is ready/, {}, { timeout: 3000 })).toBeInTheDocument()
  })

  it('shows the server message when finishing the upload is rejected', async () => {
    vi.mocked(getPresignedUrls).mockResolvedValue({
      dataset_id: '7',
      urls: [{ path: 'gtzan/train/dog/a.wav', key: 'k', url: 'https://s3/a' }],
    })
    vi.mocked(confirmDataset).mockRejectedValue(
      new ApiError(422, JSON.stringify({ detail: 'No files were uploaded for this dataset.' })),
    )
    render(<Datasets onNavigate={vi.fn()} />)

    await pickFolder([folderFile('gtzan/train/dog/a.wav', 10)])

    expect(await screen.findByText('No files were uploaded for this dataset.')).toBeInTheDocument()
  })

  it('explains validation errors from the server', async () => {
    vi.mocked(getPresignedUrls).mockRejectedValue(
      new ApiError(422, JSON.stringify({ detail: [{ msg: 'Value error, each file path must be unique within the dataset' }] })),
    )
    render(<Datasets onNavigate={vi.fn()} />)

    await pickFolder([folderFile('gtzan/train/dog/a.wav', 10)])

    expect(await screen.findByText('each file path must be unique within the dataset')).toBeInTheDocument()
    expect(uploadFileToPresignedUrl).not.toHaveBeenCalled()
  })
})
