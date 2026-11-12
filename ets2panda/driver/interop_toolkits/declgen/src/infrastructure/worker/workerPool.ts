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

import * as os from 'node:os';
import { Worker } from 'node:worker_threads';
import { forwardWorkerLog } from '../../logger';
import { DiagnosticEngine } from '../../diagnostics';
import { WorkerDiagnosticCollector } from './diagnosticCollector';
import {
  isWorkerDiagnosticMessage,
  isWorkerLogMessage,
  isWorkerTaskResult,
  WORKER_MESSAGE_KIND,
  type WorkerTaskRequest,
} from '../../shared/worker/protocol';

interface PendingTask {
  readonly payload: unknown;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
}

interface ActiveTask extends PendingTask {
  readonly taskId: number;
}

interface WorkerSlot {
  readonly worker: Worker;
  readonly diagnostics: WorkerDiagnosticCollector;
  task?: ActiveTask;
}

/** Owns the worker protocol: callers submit payloads and receive only task results. */
export class WorkerPool {
  private readonly slots: WorkerSlot[] = [];
  private readonly queue: PendingTask[] = [];
  private closed = false;
  private nextTaskId = 0;

  constructor(script: string, size: number, diagnostics: DiagnosticEngine = new DiagnosticEngine()) {
    for (let index = 0; index < size; index++) {
      const slot: WorkerSlot = {
        worker: new Worker(script, { execArgv: [] }),
        diagnostics: new WorkerDiagnosticCollector(diagnostics),
      };
      this.slots.push(slot);
      slot.worker.on('message', (message: unknown) => this.onMessage(slot, message));
      slot.worker.on('error', (error: Error) => this.finishTask(slot, error));
    }
  }

  public run<TRequest, TResult>(payload: TRequest): Promise<TResult> {
    if (this.closed) {
      return Promise.reject(new Error('Worker pool is closed'));
    }
    return new Promise<TResult>((resolve, reject) => {
      this.queue.push({ payload, resolve: resolve as (value: unknown) => void, reject });
      this.dispatch();
    });
  }

  public async close(): Promise<void> {
    this.closed = true;
    await Promise.all(this.slots.map((slot) => slot.worker.terminate()));
  }

  private onMessage(slot: WorkerSlot, message: unknown): void {
    if (isWorkerLogMessage(message)) {
      forwardWorkerLog(message);
      return;
    }
    if (isWorkerDiagnosticMessage(message)) {
      slot.diagnostics.accept(message);
      return;
    }
    if (!isWorkerTaskResult(message) || slot.task?.taskId !== message.taskId) {
      return;
    }
    if ('error' in message) {
      const error = new Error(message.error.message);
      error.stack = message.error.stack;
      this.finishTask(slot, error);
      return;
    }
    this.finishTask(slot, undefined, message.value);
  }

  private finishTask(slot: WorkerSlot, error?: Error, value?: unknown): void {
    const task = slot.task;
    if (task === undefined) {
      return;
    }
    slot.task = undefined;
    slot.diagnostics.flush();
    if (error !== undefined) {
      task.reject(error);
    } else {
      task.resolve(value);
    }
    this.dispatch();
  }

  private dispatch(): void {
    if (this.closed) {
      return;
    }
    for (const slot of this.slots) {
      const task = this.queue.shift();
      if (task === undefined) {
        return;
      }
      if (slot.task !== undefined) {
        this.queue.unshift(task);
        continue;
      }
      const activeTask: ActiveTask = { ...task, taskId: this.nextTaskId++ };
      slot.task = activeTask;
      const request: WorkerTaskRequest<unknown> = {
        kind: WORKER_MESSAGE_KIND.taskRequest,
        taskId: activeTask.taskId,
        payload: activeTask.payload,
      };
      try {
        slot.worker.postMessage(request);
      } catch (error) {
        this.finishTask(slot, error instanceof Error ? error : new Error(String(error)));
      }
    }
  }
}

export function availableWorkerCount(taskCount: number, maximum = 4): number {
  const cpus = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
  return Math.min(taskCount, maximum, Math.max(1, cpus - 1));
}

export function isEnabled(value: string | undefined): boolean {
  return value === '1' || value === 'true';
}

export function isParallelForced(): boolean {
  return isEnabled(process.env.DECLGEN_FORCE_PARALLEL);
}

export function isSerialForced(): boolean {
  return isEnabled(process.env.DECLGEN_FORCE_SERIAL) || isEnabled(process.env.DECLGEN_DEP_CLOSURE_FORCE_SERIAL);
}
