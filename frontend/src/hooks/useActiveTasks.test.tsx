import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../api/client'
import { getActiveTasks, streamActiveTasks, type ActiveTask } from '../services/taskService'
import { makeTask } from '../test/fixtures'
import { useActiveTasks } from './useActiveTasks'

vi.mock('../services/taskService', () => ({ streamActiveTasks: vi.fn(), getActiveTasks: vi.fn() }))

const streamMock = vi.mocked(streamActiveTasks)
const getMock = vi.mocked(getActiveTasks)

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange'))
}

/** A stream that stays open until aborted and lets the test push snapshots into it. */
function openStream() {
  const conn: { push: (tasks: ActiveTask[]) => void; signal?: AbortSignal } = { push: () => {} }
  streamMock.mockImplementation((onTasks, signal) => {
    conn.push = tasks => act(() => onTasks(tasks))
    conn.signal = signal
    return new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
    })
  })
  return conn
}

beforeEach(() => {
  setVisibility('visible')
  getMock.mockResolvedValue([])
})

afterEach(() => setVisibility('visible'))

describe('useActiveTasks', () => {
  it('applies streamed snapshots and reports a live connection', async () => {
    const conn = openStream()
    const { result } = renderHook(() => useActiveTasks({ intervalMs: 1000 }))
    await waitFor(() => expect(streamMock).toHaveBeenCalledTimes(1))

    conn.push([makeTask()])

    expect(result.current.tasks).toHaveLength(1)
    expect(result.current.transport).toBe('stream')
    expect(result.current.loaded).toBe(true)
    expect(getMock).not.toHaveBeenCalled() // no polling while streaming
  })

  it('moves an active task that disappears into "finished"', async () => {
    const conn = openStream()
    const { result } = renderHook(() => useActiveTasks({ intervalMs: 1000 }))
    await waitFor(() => expect(streamMock).toHaveBeenCalled())

    conn.push([makeTask({ task_id: 'job-1' })])
    conn.push([])

    expect(result.current.tasks).toEqual([])
    expect(result.current.finished.map(f => f.task.task_id)).toEqual(['job-1'])

    act(() => result.current.dismissFinished())
    expect(result.current.finished).toEqual([])
  })

  it('does not treat an expiring failed task as finished', async () => {
    const conn = openStream()
    const { result } = renderHook(() => useActiveTasks({ intervalMs: 1000 }))
    await waitFor(() => expect(streamMock).toHaveBeenCalled())

    conn.push([makeTask({ state: 'FAILURE', info: { error: 'boom' } })])
    conn.push([])

    expect(result.current.finished).toEqual([])
  })

  it('polls instead when the backend has no stream endpoint (404)', async () => {
    streamMock.mockRejectedValue(new ApiError(404, 'Not Found'))
    getMock.mockResolvedValue([makeTask()])
    const { result } = renderHook(() => useActiveTasks({ intervalMs: 30 }))

    await waitFor(() => expect(result.current.transport).toBe('polling'))
    await waitFor(() => expect(getMock.mock.calls.length).toBeGreaterThanOrEqual(3))

    expect(result.current.tasks).toHaveLength(1)
    expect(streamMock).toHaveBeenCalledTimes(1) // never retried
  })

  it('falls back to polling on a connection error, then retries the stream', async () => {
    streamMock.mockRejectedValueOnce(new Error('network down'))
    const { result } = renderHook(() => useActiveTasks({ intervalMs: 1000 }))

    await waitFor(() => expect(result.current.transport).toBe('polling'))
    expect(getMock).toHaveBeenCalledTimes(1) // UI refreshed while the stream is down

    const conn = openStream()
    await waitFor(() => expect(streamMock).toHaveBeenCalledTimes(2), { timeout: 4000 }) // after backoff
    conn.push([makeTask()])
    expect(result.current.transport).toBe('stream')
  })

  it('closes the stream while the tab is hidden and reopens it when visible', async () => {
    const conn = openStream()
    renderHook(() => useActiveTasks({ intervalMs: 1000 }))
    await waitFor(() => expect(streamMock).toHaveBeenCalledTimes(1))
    const firstSignal = conn.signal!

    act(() => setVisibility('hidden'))
    expect(firstSignal.aborted).toBe(true)

    act(() => setVisibility('visible'))
    await waitFor(() => expect(streamMock).toHaveBeenCalledTimes(2))
  })

  it('does not connect while paused', async () => {
    openStream()
    const { result } = renderHook(() => useActiveTasks({ intervalMs: 1000, paused: true }))

    await new Promise(r => setTimeout(r, 50))

    expect(result.current.transport).toBe('paused')
    expect(streamMock).not.toHaveBeenCalled()
  })

  it('aborts the stream on unmount', async () => {
    const conn = openStream()
    const { unmount } = renderHook(() => useActiveTasks({ intervalMs: 1000 }))
    await waitFor(() => expect(streamMock).toHaveBeenCalled())

    unmount()

    expect(conn.signal!.aborted).toBe(true)
  })
})
