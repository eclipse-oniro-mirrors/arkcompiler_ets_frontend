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
 * The CLI's consumer of the diagnostic engine — the seam the former
 * call-site findings rendering migrated into (M6 后半 items 1+2). One
 * instance per run(): the command actions register their validated severity
 * rules, and report() bridges every non-CliError through it:
 *
 *   fromError → engine → drain → CliEmitter (stderr) → deriveOutcome → ExitCode
 *
 * Exit semantics: a thrown error never exits 0. The code follows the native
 * severity and class of the bridged diagnostics (syntax-class error → 1,
 * everything else → 3); the severity policy governs RENDERING only —
 * suppressing a diagnostic silences its lines, not the failure that threw
 * it. Policy-driven exit changes belong to the direct-report path, where
 * producers report into a run that still completes.
 *
 * The imports above the engine are the pure diagnostics core; the heavy
 * fromError bridge stays behind the index's lazy proxy, so a run that never
 * fails never loads it.
 */

import { DiagnosticEngine, SeverityPolicy, createCliEmitter, deriveOutcome, fromError } from '../../diagnostics';
import type { Diagnostic, SeverityRule } from '../../diagnostics';
import { ExitCode } from './errors';

export class RunDiagnostics {
  private rules: readonly string[] = [];
  private runEngine: DiagnosticEngine | undefined;

  /** Main-thread engine receiving diagnostics forwarded from worker pools. */
  get engine(): DiagnosticEngine {
    this.runEngine ??= new DiagnosticEngine(SeverityPolicy.fromRules(severityRulesOf(this.rules)));
    return this.runEngine;
  }

  /**
   * Rules as validated by the CLI (`level=spec` strings, last wins at drain
   * time). Registered by the command actions before any work that can throw.
   */
  registerRules(rules: readonly string[]): void {
    this.rules = rules;
    this.runEngine = undefined;
  }

  /** Render all worker diagnostics and derive their exit code. */
  finish(): ExitCode {
    const diagnostics = this.engine.drain();
    createCliEmitter().emit(diagnostics);
    const outcome = deriveOutcome(diagnostics);
    return outcome === 'source-error' ? ExitCode.SOURCE : outcome === 'tool-error' ? ExitCode.CONFIG : ExitCode.SUCCESS;
  }

  /** Bridge a caught error through the engine, render it, and derive the exit code. */
  reportAsDiagnostics(error: unknown): ExitCode {
    const diagnostics = fromError.errorToDiagnostics(error);
    for (const diagnostic of diagnostics) {
      this.engine.report(diagnostic);
    }
    this.finish();
    return exitCodeOf(diagnostics);
  }
}

/** Preserve the native-severity outcome for an exception while rendering with the run policy. */
function exitCodeOf(diagnostics: readonly Diagnostic[]): ExitCode {
  const native = diagnostics.map((diagnostic) => ({
    ...diagnostic,
    effectiveLevel: diagnostic.severity,
    overridden: false,
  }));
  return deriveOutcome(native) === 'source-error' ? ExitCode.SOURCE : ExitCode.CONFIG;
}

/** Split already-validated `level=spec` strings into policy rules. */
function severityRulesOf(rules: readonly string[]): readonly SeverityRule[] {
  return rules.map((rule) => {
    const separator = rule.indexOf('=');
    return { level: rule.slice(0, separator) as SeverityRule['level'], spec: rule.slice(separator + 1) };
  });
}
