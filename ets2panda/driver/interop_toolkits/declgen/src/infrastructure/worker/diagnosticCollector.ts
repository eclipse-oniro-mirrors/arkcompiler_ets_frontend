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

import type { DiagnosticEngine } from '../../diagnostics';
import type { Diagnostic, DiagnosticSeverity } from '../../diagnostics';
import type { WorkerDiagnosticMessage } from '../../shared/worker/protocol';

/** Replays worker-local diagnostic state in the main thread before a task settles. */
export class WorkerDiagnosticCollector {
  private readonly engines = new Map<number, Diagnostic[]>();

  constructor(private readonly destination: DiagnosticEngine) {}

  accept(message: WorkerDiagnosticMessage): void {
    if (message.operation === 'report') {
      const diagnostics = this.engines.get(message.engineId) ?? [];
      diagnostics.push(message.diagnostic);
      this.engines.set(message.engineId, diagnostics);
      return;
    }
    const diagnostics = this.engines.get(message.engineId) ?? [];
    const retained = retainCheckpoint(diagnostics, message.checkpoint.counts);
    if (retained === 0) {
      this.engines.delete(message.engineId);
    } else {
      this.engines.set(message.engineId, diagnostics.slice(0, retained));
    }
  }

  flush(): void {
    for (const diagnostics of this.engines.values()) {
      for (const diagnostic of diagnostics) {
        this.destination.report(diagnostic);
      }
    }
    this.engines.clear();
  }
}

function retainCheckpoint(
  diagnostics: readonly Diagnostic[],
  counts: Readonly<Record<DiagnosticSeverity, number>>,
): number {
  const seen: Record<DiagnosticSeverity, number> = { error: 0, warning: 0, info: 0 };
  let retained = 0;
  for (const diagnostic of diagnostics) {
    seen[diagnostic.severity] += 1;
    if (seen[diagnostic.severity] > counts[diagnostic.severity]) {
      break;
    }
    retained += 1;
  }
  return retained;
}
