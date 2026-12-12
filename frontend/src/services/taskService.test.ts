// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import client from '../api/client'
import { makeTask } from '../test/fixtures'
import { streamActiveTasks } from './taskService'

vi.mock('../api/client', () => ({ default: { stream: vi.fn(), get: vi.fn() } }))

/** A streaming Response that delivers `chunks` as separate network reads. */
function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
}

const tasksEvent = (epoch: number) => `event: tasks\ndata: ${JSON.stringify([makeTask({ info: { epoch } })])}\n\n`

describe('streamActiveTasks', () => {
  const stream = vi.mocked(client.stream)
  const signal = new AbortController().signal

  it('delivers each tasks event and resolves "closed" when the server ends the stream', async () => {
    stream.mockResolvedValue(sseResponse([tasksEvent(1), tasksEvent(2)]))
    const received: number[] = []

    const end = await streamActiveTasks(tasks => received.push(tasks[0].info!.epoch as number), signal)

    expect(received).toEqual([1, 2])
    expect(end).toBe('closed')
    expect(stream).toHaveBeenCalledWith('/tasks/stream', signal)
  })

  it('reassembles events split across network chunks', async () => {
    const event = tasksEvent(7)
    const cut = Math.floor(event.length / 2)
    stream.mockResolvedValue(sseResponse([event.slice(0, 5), event.slice(5, cut), event.slice(cut)]))
    const onTasks = vi.fn()

    await streamActiveTasks(onTasks, signal)

    expect(onTasks).toHaveBeenCalledTimes(1)
    expect(onTasks.mock.calls[0][0][0].info.epoch).toBe(7)
  })

  it('accepts CRLF line endings and ignores keep-alive comments', async () => {
    const crlf = tasksEvent(3).replace(/\n/g, '\r\n')
    stream.mockResolvedValue(sseResponse([': keepalive\r\n\r\n', crlf, ': keepalive\n\n']))
    const onTasks = vi.fn()

    await streamActiveTasks(onTasks, signal)

    expect(onTasks).toHaveBeenCalledTimes(1)
  })

  it('handles an empty task list', async () => {
    stream.mockResolvedValue(sseResponse(['event: tasks\ndata: []\n\n']))
    const onTasks = vi.fn()

    await streamActiveTasks(onTasks, signal)

    expect(onTasks).toHaveBeenCalledWith([])
  })

  it('resolves "reauth" when the token is about to expire', async () => {
    stream.mockResolvedValue(sseResponse([tasksEvent(1), 'event: reauth\ndata: {}\n\n', tasksEvent(2)]))
    const onTasks = vi.fn()

    expect(await streamActiveTasks(onTasks, signal)).toBe('reauth')
    expect(onTasks).toHaveBeenCalledTimes(1) // nothing after reauth is processed
  })

  it('propagates connection errors', async () => {
    stream.mockRejectedValue(new Error('network down'))

    await expect(streamActiveTasks(vi.fn(), signal)).rejects.toThrow('network down')
  })
})
