import { FILE_TASK_WORKER_OPTIONS } from './file-task-worker-options';

describe('FILE_TASK_WORKER_OPTIONS', () => {
  it('keeps the lock long enough for CPU-heavy imports and never re-runs a stalled import', () => {
    expect(FILE_TASK_WORKER_OPTIONS).toEqual({
      lockDuration: 600_000,
      maxStalledCount: 0,
    });
  });
});
