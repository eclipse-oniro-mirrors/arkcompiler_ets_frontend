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

import { parentPort } from 'node:worker_threads';

import { DiagnosticEngine } from '../../../../lib/diagnostics';
import {
  WORKER_MESSAGE_KIND,
  type WorkerTaskRequest,
  type WorkerTaskResult,
} from '../../../../lib/shared/worker/protocol';

const diagnostic = {
  code: '12006001',
  name: 'worker-task-timeout',
  severity: 'warning' as const,
  category: 'worker',
  producer: 'test:worker',
  message: 'accepted',
};

parentPort?.on('message', (request: WorkerTaskRequest<void>) => {
  const engine = new DiagnosticEngine();
  engine.report(diagnostic);
  const checkpoint = engine.checkpoint();
  engine.report({ ...diagnostic, message: 'rolled back' });
  engine.rollback(checkpoint);
  const result: WorkerTaskResult<void> = {
    kind: WORKER_MESSAGE_KIND.taskResult,
    taskId: request.taskId,
    value: undefined,
  };
  parentPort?.postMessage(result);
});
