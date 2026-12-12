import { useCallback, useEffect, useRef, useState } from 'react'
import { getActiveTasks, streamActiveTasks, type ActiveTask } from '../services/taskService'
import { ApiError, errorDetail } from '../api/client'
import { isActive } from '../utils/tasks'

export interface FinishedTask {
  task: ActiveTask
  finishedAt: number
}

/**
 * How updates currently arrive:
 * - `stream`: live push over Server-Sent Events.
 * - `polling`: fallback while the stream is unavailable (or unsupported).
 * - `connecting`: opening the stream.
 * - `paused`: updates are paused by the user.
 */
export type Transport = 'stream' | 'polling' | 'connecting' | 'paused'

export interface ActiveTasksState {
  tasks: ActiveTask[]
  /** Tasks seen running in this session that have since left the active list. */
  finished: FinishedTask[]
  lastUpdated: number | null
  error: string | null
  loaded: boolean
  transport: Transport
  refresh: () => Promise<void>
  dismissFinished: () => void
}

const MAX_FINISHED = 20
const MAX_BACKOFF_MS = 30_000

/**
 * Keeps the user's task list current.
 *
 * Prefers a push stream (`GET /tasks/stream`, Server-Sent Events): the server
 * sends a fresh list whenever a task is queued, starts, reports progress or
 * finishes. If the stream can't be opened or drops, it falls back to polling
 * `GET /tasks/` and retries the stream with exponential backoff. Backends
 * without the stream endpoint (404) are polled permanently.
 *
 * While the tab is hidden the stream is closed (no idle connections per
 * background tab); it reopens, with an immediate snapshot, when the tab is
 * visible again.
 *
 * The backend lists only active and failed tasks, so a task that disappears
 * while it was active has finished. Those are kept in `finished` so the UI can
 * show "completed" rows instead of rows silently vanishing.
 */
export function useActiveTasks({
  intervalMs,
  idleIntervalMs = intervalMs,
  paused = false,
}: {
  /** Polling-fallback interval while at least one task is queued or running. */
  intervalMs: number
  /** Polling-fallback interval when nothing is running (defaults to `intervalMs`). */
  idleIntervalMs?: number
  paused?: boolean
}): ActiveTasksState {
  const [tasks, setTasks] = useState<ActiveTask[]>([])
  const [finished, setFinished] = useState<FinishedTask[]>([])
  const [lastUpdated, setLastUpdated] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [connection, setConnection] = useState<Exclude<Transport, 'paused'>>('connecting')

  const previous = useRef<ActiveTask[] | null>(null)
  const inFlight = useRef(false)
  const streamSupported = useRef(true)

  // Read by the long-running loop below without restarting it.
  const pollInterval = useRef(idleIntervalMs)
  useEffect(() => {
    pollInterval.current = tasks.some(isActive) ? intervalMs : idleIntervalMs
  }, [tasks, intervalMs, idleIntervalMs])

  const apply = useCallback((next: ActiveTask[]) => {
    const nextIds = new Set(next.map(t => t.task_id))
    const prev = previous.current
    const now = Date.now()
    if (prev) {
      const done = prev.filter(t => isActive(t) && !nextIds.has(t.task_id))
      setFinished(f => {
        const kept = f.filter(x => !nextIds.has(x.task.task_id))
        if (done.length === 0 && kept.length === f.length) return f
        return [...done.map(task => ({ task, finishedAt: now })), ...kept].slice(0, MAX_FINISHED)
      })
    }
    previous.current = next
    setTasks(next)
    setLastUpdated(now)
    setError(null)
    setLoaded(true)
  }, [])

  const refresh = useCallback(async () => {
    if (inFlight.current) return
    inFlight.current = true
    try {
      apply(await getActiveTasks())
    } catch (err) {
      setError(errorDetail(err, 'Could not reach the server.'))
      setLoaded(true)
    } finally {
      inFlight.current = false
    }
  }, [apply])

  useEffect(() => {
    if (paused) return
    let cancelled = false
    let connectionAbort: AbortController | null = null
    let wake: (() => void) | null = null

    const sleep = (ms: number) =>
      new Promise<void>(resolve => {
        const id = setTimeout(resolve, ms)
        wake = () => { clearTimeout(id); resolve() }
      })
    const isVisible = () => document.visibilityState === 'visible'

    const onVisibility = () => {
      if (!isVisible()) connectionAbort?.abort() // drop the stream while hidden
      wake?.() // re-evaluate immediately (reconnect / refresh when shown)
    }
    document.addEventListener('visibilitychange', onVisibility)

    const run = async () => {
      let failures = 0
      while (!cancelled) {
        if (!isVisible()) {
          await sleep(60_000) // woken early by visibilitychange
          continue
        }

        if (!streamSupported.current) {
          setConnection('polling')
          await refresh()
          await sleep(pollInterval.current)
          continue
        }

        setConnection('connecting')
        const abort = new AbortController()
        connectionAbort = abort
        try {
          const end = await streamActiveTasks(next => {
            failures = 0
            setConnection('stream')
            apply(next)
          }, abort.signal)
          // 'reauth': reconnect right away with a refreshed token.
          // 'closed': server or proxy ended the stream; brief pause, then reconnect.
          if (end === 'closed') await sleep(1000)
        } catch (err) {
          if (cancelled) return
          // We closed it ourselves (tab hidden): not a failure. The loop waits while
          // hidden, or reconnects at once if the tab is already visible again.
          if (abort.signal.aborted) continue
          if (err instanceof ApiError && err.status === 404) {
            streamSupported.current = false // older backend: poll instead
            continue
          }
          failures++
          setConnection('polling')
          await refresh() // keep the UI current while the stream is down
          await sleep(Math.min(MAX_BACKOFF_MS, 1000 * 2 ** failures))
        } finally {
          connectionAbort = null
        }
      }
    }

    void run()
    return () => {
      cancelled = true
      connectionAbort?.abort()
      wake?.()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [paused, refresh, apply])

  const dismissFinished = useCallback(() => setFinished([]), [])

  return {
    tasks,
    finished,
    lastUpdated,
    error,
    loaded,
    transport: paused ? 'paused' : connection,
    refresh,
    dismissFinished,
  }
}
