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
import * as declarationGeneration from '../../abilities/declaration-generation';
import {
  WORKER_MESSAGE_KIND,
  workerFailure,
  type WorkerTaskRequest,
  type WorkerTaskResult,
} from '../../shared/worker/protocol';

if (parentPort === null) {
  throw new Error('Declaration generation worker must run in a worker thread');
}

async function main(request: WorkerTaskRequest<declarationGeneration.TargetGenerationRequest>): Promise<void> {
  let result: WorkerTaskResult<declarationGeneration.TargetGenerationResult>;
  try {
    const value = await declarationGeneration.generateTargetDeclarations(request.payload);
    result = { kind: WORKER_MESSAGE_KIND.taskResult, taskId: request.taskId, value };
  } catch (error) {
    const failure = workerFailure(error);
    result = {
      kind: WORKER_MESSAGE_KIND.taskResult,
      taskId: request.taskId,
      error: { ...failure, message: `Target '${request.payload.targetLayout.targetName}': ${failure.message}` },
    };
  }
  parentPort?.postMessage(result);
}

parentPort.on('message', (request: WorkerTaskRequest<declarationGeneration.TargetGenerationRequest>) => {
  void main(request);
});
