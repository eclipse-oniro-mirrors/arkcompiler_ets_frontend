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

import { isMainThread, parentPort } from 'node:worker_threads';

import type { Diagnostic } from './diagnostic';
import type { DiagnosticCheckpoint } from './engine';
import { WORKER_MESSAGE_KIND } from '../shared/worker/protocol';

export interface DiagnosticTransport {
  report(diagnostic: Diagnostic): void;
  rollback(checkpoint: DiagnosticCheckpoint): void;
}

let nextEngineId = 0;

/** A worker-local transport; main-thread engines remain entirely local. */
export function diagnosticTransport(): DiagnosticTransport | undefined {
  if (isMainThread || parentPort === null) {
    return undefined;
  }
  const engineId = nextEngineId++;
  const port = parentPort;
  return {
    report: (diagnostic): void => {
      port.postMessage({ kind: WORKER_MESSAGE_KIND.diagnostic, engineId, operation: 'report', diagnostic });
    },
    rollback: (checkpoint): void => {
      port.postMessage({ kind: WORKER_MESSAGE_KIND.diagnostic, engineId, operation: 'rollback', checkpoint });
    },
  };
}
