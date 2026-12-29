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

import type { Diagnostic } from '../../diagnostics/diagnostic';
import type { DiagnosticCheckpoint } from '../../diagnostics/engine';

export const WORKER_MESSAGE_KIND = {
  log: 'log',
  diagnostic: 'diagnostic',
  taskRequest: 'task-request',
  taskResult: 'task-result',
} as const;

export type WorkerMessageKind = (typeof WORKER_MESSAGE_KIND)[keyof typeof WORKER_MESSAGE_KIND];

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface WorkerLogMessage {
  readonly kind: typeof WORKER_MESSAGE_KIND.log;
  readonly level: LogLevel;
  readonly category: string;
  readonly message: string;
}

export type WorkerDiagnosticMessage =
  | {
      readonly kind: typeof WORKER_MESSAGE_KIND.diagnostic;
      readonly engineId: number;
      readonly operation: 'report';
      readonly diagnostic: Diagnostic;
    }
  | {
      readonly kind: typeof WORKER_MESSAGE_KIND.diagnostic;
      readonly engineId: number;
      readonly operation: 'rollback';
      readonly checkpoint: DiagnosticCheckpoint;
    };

export interface WorkerTaskRequest<T> {
  readonly kind: typeof WORKER_MESSAGE_KIND.taskRequest;
  readonly taskId: number;
  readonly payload: T;
}

export interface WorkerFailure {
  readonly message: string;
  readonly stack?: string;
}

export type WorkerTaskResult<T> =
  | {
      readonly kind: typeof WORKER_MESSAGE_KIND.taskResult;
      readonly taskId: number;
      readonly value: T;
    }
  | {
      readonly kind: typeof WORKER_MESSAGE_KIND.taskResult;
      readonly taskId: number;
      readonly error: WorkerFailure;
    };

export type WorkerMessage<TRequest, TResult> =
  | WorkerLogMessage
  | WorkerDiagnosticMessage
  | WorkerTaskRequest<TRequest>
  | WorkerTaskResult<TResult>;

export function isWorkerLogMessage(value: unknown): value is WorkerLogMessage {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const message = value as Partial<WorkerLogMessage>;
  return (
    message.kind === WORKER_MESSAGE_KIND.log &&
    typeof message.category === 'string' &&
    typeof message.message === 'string'
  );
}

export function isWorkerTaskResult<T>(value: unknown): value is WorkerTaskResult<T> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const message = value as Partial<WorkerTaskResult<T>>;
  return message.kind === WORKER_MESSAGE_KIND.taskResult && typeof message.taskId === 'number';
}

export function isWorkerDiagnosticMessage(value: unknown): value is WorkerDiagnosticMessage {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const message = value as Partial<WorkerDiagnosticMessage>;
  return message.kind === WORKER_MESSAGE_KIND.diagnostic && typeof message.engineId === 'number';
}

export function workerFailure(error: unknown): WorkerFailure {
  return error instanceof Error ? { message: error.message, stack: error.stack } : { message: String(error) };
}
