/*
 * Copyright (c) 2026 Huawei Device Co., Ltd.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/*
 * The diagnostic engine: the single authority for one run. Producers report
 * diagnostics; drain() hands the whole batch to an emitter exactly once.
 *
 * Mirrors the C++ es2panda DiagnosticEngine semantics (Save/Rollback) so the
 * two engines behave the same: checkpoints let producers discard speculative
 * diagnostics (dynamic try-convert paths, CHECKED-stage semantic probing).
 *
 * The engine never exits the process and never renders: those belong to the
 * mode boundary and the emitters respectively.
 */

import type { Diagnostic, DiagnosticSeverity, EffectiveDiagnostic } from './diagnostic';
import { SeverityPolicy } from './policy';
import type { DiagnosticLevel } from './policy';
import { diagnosticTransport, type DiagnosticTransport } from './ipc';

/** Opaque marker of how many diagnostics each severity bucket held. */
export interface DiagnosticCheckpoint {
  readonly counts: Readonly<Record<DiagnosticSeverity, number>>;
}

export class DiagnosticEngine {
  private readonly policy: SeverityPolicy;
  private readonly diagnostics: Diagnostic[] = [];
  private readonly transport: DiagnosticTransport | undefined;
  private drained = false;

  constructor(
    policy: SeverityPolicy = SeverityPolicy.identity(),
    transport: DiagnosticTransport | undefined = diagnosticTransport(),
  ) {
    this.policy = policy;
    this.transport = transport;
  }

  report(diagnostic: Diagnostic): void {
    this.assertLive();
    this.diagnostics.push(diagnostic);
    this.transport?.report(diagnostic);
  }

  /** Snapshot for rollback: see the C++ DiagnosticEngine::Save analogue. */
  checkpoint(): DiagnosticCheckpoint {
    const counts: Record<DiagnosticSeverity, number> = { error: 0, warning: 0, info: 0 };
    for (const diagnostic of this.diagnostics) {
      counts[diagnostic.severity] += 1;
    }
    return { counts };
  }

  /** Drop everything reported after the checkpoint (inclusive of nothing before). */
  rollback(checkpoint: DiagnosticCheckpoint): void {
    this.assertLive();
    let toKeep = 0;
    const seen: Record<DiagnosticSeverity, number> = { error: 0, warning: 0, info: 0 };
    for (const diagnostic of this.diagnostics) {
      seen[diagnostic.severity] += 1;
      if (seen[diagnostic.severity] > checkpoint.counts[diagnostic.severity]) {
        break;
      }
      toKeep += 1;
    }
    this.transport?.rollback(checkpoint);
    this.diagnostics.length = toKeep;
  }

  /** Policy-resolved: a promoted warning counts as an error here. */
  hasErrors(): boolean {
    for (const diagnostic of this.diagnostics) {
      if (this.policy.apply(diagnostic).level === 'error') {
        return true;
      }
    }
    return false;
  }

  severityCounts(): Record<DiagnosticSeverity, number> {
    const counts: Record<DiagnosticSeverity, number> = { error: 0, warning: 0, info: 0 };
    for (const diagnostic of this.diagnostics) {
      counts[diagnostic.severity] += 1;
    }
    return counts;
  }

  /**
   * Hand over everything: stable order (file → line → severity → code, ties
   * keep insertion order), duplicates dropped, severity policy applied.
   * One-shot: consuming — the batch is handed over and the engine is spent.
   */
  drain(): readonly EffectiveDiagnostic[] {
    this.drained = true;
    const effective: EffectiveDiagnostic[] = [];
    for (const diagnostic of deduplicate(this.diagnostics)) {
      const { level, overridden } = this.policy.apply(diagnostic);
      const effectiveLevel = toSeverity(level);
      if (effectiveLevel === undefined) {
        continue; // suppressed
      }
      effective.push({ ...diagnostic, effectiveLevel, overridden });
    }
    effective.sort(compareDiagnostics);
    this.diagnostics.length = 0; // consumed: the batch is handed over
    return effective;
  }

  private assertLive(): void {
    if (this.drained) {
      throw new Error('DiagnosticEngine already drained; create a new engine per run');
    }
  }
}

function deduplicate(diagnostics: readonly Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  const result: Diagnostic[] = [];
  for (const diagnostic of diagnostics) {
    const key = `${diagnostic.code}|${diagnostic.range?.fileName ?? ''}|${diagnostic.range?.start ?? ''}|${diagnostic.message}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(diagnostic);
  }
  return result;
}

function compareDiagnostics(a: EffectiveDiagnostic, b: EffectiveDiagnostic): number {
  const fileA = a.range?.fileName ?? '';
  const fileB = b.range?.fileName ?? '';
  if (fileA !== fileB) {
    return fileA < fileB ? -1 : 1;
  }
  const lineA = a.range?.line ?? Number.MAX_SAFE_INTEGER;
  const lineB = b.range?.line ?? Number.MAX_SAFE_INTEGER;
  if (lineA !== lineB) {
    return lineA - lineB;
  }
  const rankA = severityRank(a.effectiveLevel);
  const rankB = severityRank(b.effectiveLevel);
  if (rankA !== rankB) {
    return rankA - rankB;
  }
  if (a.code !== b.code) {
    return a.code < b.code ? -1 : 1;
  }
  return 0; // stable sort keeps insertion order for ties
}

function severityRank(severity: DiagnosticSeverity): number {
  switch (severity) {
    case 'error':
      return 0;
    case 'warning':
      return 1;
    case 'info':
      return 2;
    default:
      return severity satisfies never;
  }
}

function toSeverity(level: DiagnosticLevel): DiagnosticSeverity | undefined {
  switch (level) {
    case 'error':
      return 'error';
    case 'warning':
      return 'warning';
    case 'info':
      return 'info';
    case 'suppress':
      return undefined;
  }
}
