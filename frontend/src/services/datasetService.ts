import client from '../api/client'

interface PresignedItem {
  path: string
  key: string
  url: string
}

interface PresignResponse {
  dataset_id: string
  urls: PresignedItem[]
}

export interface Dataset {
  id: number
  name: string
  description: string
  s3_prefix: string
  status: string
  size_bytes: number | null
  num_files: number | null
  created_at: string
}

export function getDatasets(): Promise<Dataset[]> {
  return client.get<Dataset[]>('/datasets')
}

export interface StorageLimits {
  user_space_limit: number
}

export function getStorageLimits(): Promise<StorageLimits> {
  return client.get<StorageLimits>('/datasets/limits')
}

export interface UploadFileSpec {
  /** Relative path including the top-level folder, e.g. "gtzan/train/dog/a.wav". */
  path: string
  /** Exact size in bytes; the presigned URL only accepts a body of this size. */
  size: number
}

export function getPresignedUrls(files: UploadFileSpec[], datasetName: string, description: string): Promise<PresignResponse> {
  return client.post<PresignResponse>('/datasets/presigned', { dataset_name: datasetName, description, files })
}

/** Finish an upload. The server measures the stored size and file count itself. */
export function confirmDataset(datasetId: string): Promise<Dataset> {
  return client.post<Dataset>(`/datasets/${datasetId}/confirm`, {})
}

export function markDatasetError(datasetId: string): Promise<void> {
  return client.patch(`/datasets/${datasetId}/error`)
}

export function getDatasetSplits(datasetId: number): Promise<string[]> {
  return client.get<string[]>(`/datasets/${datasetId}/splits`)
}

export function deleteDataset(datasetId: number): Promise<void> {
  return client.delete(`/datasets/${datasetId}`)
}

export async function uploadFileToPresignedUrl(url: string, file: File): Promise<void> {
  const response = await fetch(url, { method: 'PUT', body: file, headers: { 'Content-Type': 'audio/wav' } })
  if (!response.ok) throw new Error(`Upload failed for ${file.name}: HTTP ${response.status}`)
}
