import client from '../api/client';

export interface ActiveTask {
  task_id: string;
  run_id: number;
  experiment_name: string;
  task_type: 'train' | 'train_evaluation' | 'deployment';
  created_at: string;
  state: 'PENDING' | 'STARTED' | 'PROGRESS' | 'SUCCESS' | 'FAILURE' | 'REVOKED';
  info: Record<string, unknown> | null;
}

/** Fetches all active or failed Celery tasks. */
export const getActiveTasks = (): Promise<ActiveTask[]> =>
  client.get<ActiveTask[]>('/tasks/');

/** Why a task stream ended without an error. */
export type StreamEnd = 'reauth' | 'closed';

/**
 * Subscribes to `GET /tasks/stream` (Server-Sent Events) and calls `onTasks`
 * with the full task list on connect and whenever it changes.
 *
 * Resolves when the server ends the stream: `'reauth'` means the access token
 * is about to expire and the caller should reconnect (which refreshes it).
 * Rejects on network/HTTP errors and when `signal` is aborted.
 */
export async function streamActiveTasks(
  onTasks: (tasks: ActiveTask[]) => void,
  signal: AbortSignal,
): Promise<StreamEnd> {
  const response = await client.stream('/tasks/stream', signal);
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return 'closed';
      buffer += value.replace(/\r/g, '');

      // Events are separated by a blank line.
      let boundary: number;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);

        let event = 'message';
        const data: string[] = [];
        for (const line of block.split('\n')) {
          if (line.startsWith(':')) continue; // keep-alive comment
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
        }

        if (event === 'reauth') return 'reauth';
        if (event === 'tasks' && data.length > 0) onTasks(JSON.parse(data.join('\n')) as ActiveTask[]);
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}
