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

import * as path from 'node:path';

import { DiagnosticEngine } from '../../../src/diagnostics';
import { WorkerPool } from '../../../src/infrastructure/worker/workerPool';

describe('worker diagnostic IPC integration', () => {
  it('collects accepted diagnostics without forwarding rolled-back probes', async () => {
    const diagnostics = new DiagnosticEngine();
    const pool = new WorkerPool(path.resolve(__dirname, 'fixtures/diagnosticWorker.js'), 1, diagnostics);
    try {
      await pool.run<void, void>(undefined);
      expect(diagnostics.drain().map((diagnostic) => diagnostic.message)).toEqual(['accepted']);
    } finally {
      await pool.close();
    }
  });
});
