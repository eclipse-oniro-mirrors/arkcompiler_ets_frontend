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

import { DiagnosticEngine } from '../../diagnostics';
import { availableWorkerCount, WorkerPool } from '../worker/workerPool';

const scriptRoot =
  path.extname(__filename) === '.ts'
    ? path.resolve(__dirname, '../../../lib/infrastructure/worker')
    : path.resolve(__dirname, '../worker');

export type Executor = Pick<WorkerPool, 'run'>;

/** One owner per run. Stages can borrow executors but cannot close them. */
export class GenerationSession {
  private dependencyPool?: WorkerPool;
  private generationPool?: WorkerPool;
  private closed = false;

  constructor(readonly diagnostics = new DiagnosticEngine()) {}

  dependency(): Executor {
    return (this.dependencyPool ??= this.createPool('dependencyWorker.js'));
  }

  generation(): Executor {
    return (this.generationPool ??= this.createPool('generationWorker.js'));
  }

  private createPool(script: string): WorkerPool {
    if (this.closed) {
      throw new Error('Generation session is closed');
    }
    return new WorkerPool(path.join(scriptRoot, script), availableWorkerCount(4), this.diagnostics);
  }

  async close(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    const pools = [this.dependencyPool, this.generationPool];
    this.dependencyPool = undefined;
    this.generationPool = undefined;
    await Promise.all(pools.map((pool) => pool?.close()));
  }
}
