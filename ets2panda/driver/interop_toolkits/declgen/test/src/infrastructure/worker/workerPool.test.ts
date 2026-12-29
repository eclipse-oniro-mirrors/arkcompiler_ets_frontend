/*
 * Copyright (c) 2026 Huawei Device Co., Ltd.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { WorkerPool } from '../../../../src/infrastructure/worker/workerPool';
import { Worker } from 'node:worker_threads';
import { forwardWorkerLog } from '../../../../src/logger';
import { DiagnosticEngine } from '../../../../src/diagnostics';
import { WORKER_MESSAGE_KIND } from '../../../../src/shared/worker/protocol';

jest.mock('node:worker_threads', () => ({ Worker: jest.fn(), isMainThread: true, parentPort: null }));
jest.mock('../../../../src/logger', () => ({ forwardWorkerLog: jest.fn() }));

describe('WorkerPool', () => {
  it('forwards logs without completing tasks and correlates task results', async () => {
    const listeners = new Map<string, (message: unknown) => void>();
    const worker = {
      terminate: jest.fn().mockResolvedValue(0),
      postMessage: jest.fn(),
      on: jest.fn((event: string, listener: (message: unknown) => void) => listeners.set(event, listener)),
    };
    (Worker as unknown as jest.Mock).mockImplementation(() => worker);
    const diagnostics = new DiagnosticEngine();
    const pool = new WorkerPool('/tmp/worker-pool-test.js', 1, diagnostics);

    const first = pool.run<string, string>('first');
    const second = pool.run<string, string>('second');
    expect(worker.postMessage).toHaveBeenCalledTimes(1);
    const request = worker.postMessage.mock.calls[0][0];
    expect(request).toEqual({ kind: WORKER_MESSAGE_KIND.taskRequest, taskId: 0, payload: 'first' });

    const log = { kind: WORKER_MESSAGE_KIND.log, level: 'debug', category: 'test', message: 'from worker' };
    listeners.get('message')?.(log);
    expect(forwardWorkerLog).toHaveBeenCalledWith(log);
    expect(worker.postMessage).toHaveBeenCalledTimes(1);

    const diagnostic = {
      code: '12000003',
      name: 'unexpected-error',
      severity: 'error',
      category: 'internal',
      producer: 'test',
      message: 'diagnostic from worker',
    } as const;
    listeners.get('message')?.({
      kind: WORKER_MESSAGE_KIND.diagnostic,
      engineId: 0,
      operation: 'report',
      diagnostic,
    });
    expect(diagnostics.severityCounts().error).toBe(0);
    expect(worker.postMessage).toHaveBeenCalledTimes(1);

    listeners.get('message')?.({ kind: WORKER_MESSAGE_KIND.taskResult, taskId: 99, value: 'stale' });
    expect(worker.postMessage).toHaveBeenCalledTimes(1);
    listeners.get('message')?.({ kind: WORKER_MESSAGE_KIND.taskResult, taskId: 0, value: 'first result' });
    await expect(first).resolves.toBe('first result');
    expect(worker.postMessage).toHaveBeenCalledTimes(2);

    listeners.get('message')?.({ kind: WORKER_MESSAGE_KIND.taskResult, taskId: 1, value: 'second result' });
    await expect(second).resolves.toBe('second result');
    expect(diagnostics.drain().map((diagnostic) => diagnostic.message)).toEqual(['diagnostic from worker']);
    await pool.close();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it('does not commit worker diagnostics rolled back before task completion', async () => {
    const listeners = new Map<string, (message: unknown) => void>();
    const worker = {
      terminate: jest.fn().mockResolvedValue(0),
      postMessage: jest.fn(),
      on: jest.fn((event: string, listener: (message: unknown) => void) => listeners.set(event, listener)),
    };
    (Worker as unknown as jest.Mock).mockImplementation(() => worker);
    const diagnostics = new DiagnosticEngine();
    const pool = new WorkerPool('/tmp/worker-pool-test.js', 1, diagnostics);
    const result = pool.run<string, void>('task');
    const diagnostic = {
      code: '12000003',
      name: 'unexpected-error',
      severity: 'error',
      category: 'internal',
      producer: 'test',
      message: 'speculative',
    } as const;
    listeners.get('message')?.({ kind: WORKER_MESSAGE_KIND.diagnostic, engineId: 0, operation: 'report', diagnostic });
    listeners.get('message')?.({
      kind: WORKER_MESSAGE_KIND.diagnostic,
      engineId: 0,
      operation: 'rollback',
      checkpoint: { counts: { error: 0, warning: 0, info: 0 } },
    });
    listeners.get('message')?.({ kind: WORKER_MESSAGE_KIND.taskResult, taskId: 0, value: undefined });
    await result;
    expect(diagnostics.drain()).toHaveLength(0);
    await pool.close();
  });
});
