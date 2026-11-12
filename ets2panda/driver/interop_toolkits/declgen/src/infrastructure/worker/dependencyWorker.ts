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

import {
  WORKER_MESSAGE_KIND,
  workerFailure,
  type WorkerTaskRequest,
  type WorkerTaskResult,
} from '../../shared/worker/protocol';
import {
  resolveDependencyWorker,
  type DependencyWorkerRequest,
} from '../../abilities/dependency-analysis/dependencyWorkerTask';

if (parentPort === null) {
  throw new Error('Dependency worker must run in a worker thread');
}

parentPort.on('message', (request: WorkerTaskRequest<DependencyWorkerRequest>) => {
  let result: WorkerTaskResult<readonly string[]>;
  try {
    const value = resolveDependencyWorker(request.payload);
    result = { kind: WORKER_MESSAGE_KIND.taskResult, taskId: request.taskId, value };
  } catch (error) {
    result = { kind: WORKER_MESSAGE_KIND.taskResult, taskId: request.taskId, error: workerFailure(error) };
  }
  parentPort?.postMessage(result);
});
