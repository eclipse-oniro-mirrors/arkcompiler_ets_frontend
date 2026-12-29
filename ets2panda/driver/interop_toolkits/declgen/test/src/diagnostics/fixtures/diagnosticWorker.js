'use strict';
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
Object.defineProperty(exports, '__esModule', { value: true });
const node_worker_threads_1 = require('node:worker_threads');
const diagnostics_1 = require('../../../../lib/diagnostics');
const protocol_1 = require('../../../../lib/shared/worker/protocol');
const diagnostic = {
  code: '12006001',
  name: 'worker-task-timeout',
  severity: 'warning',
  category: 'worker',
  producer: 'test:worker',
  message: 'accepted',
};
node_worker_threads_1.parentPort?.on('message', (request) => {
  const engine = new diagnostics_1.DiagnosticEngine();
  engine.report(diagnostic);
  const checkpoint = engine.checkpoint();
  engine.report({ ...diagnostic, message: 'rolled back' });
  engine.rollback(checkpoint);
  const result = {
    kind: protocol_1.WORKER_MESSAGE_KIND.taskResult,
    taskId: request.taskId,
    value: undefined,
  };
  node_worker_threads_1.parentPort?.postMessage(result);
});
