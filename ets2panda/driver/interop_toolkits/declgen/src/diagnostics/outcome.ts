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
 * Exit outcome derivation. The exit code is a pure function of the diagnostic
 * error class: syntax-class errors mean "fix your sources" (exit 1), every
 * other class means "fix your environment / configuration / file a bug"
 * (exit 3). The CLI maps these onto its ExitCode enum; the engine itself
 * knows no CLI.
 */

import { classOf } from './codes';
import type { DiagnosticClass, EffectiveDiagnostic } from './diagnostic';

export type Outcome = 'success' | 'source-error' | 'tool-error';

/**
 * Classes whose errors mean the user must edit source code to fix them.
 * Everything else is a tool/environment problem (exit 3).
 */
const SOURCE_ERROR_CLASSES: ReadonlySet<DiagnosticClass> = new Set(['syntax']);

export function deriveOutcome(diagnostics: readonly EffectiveDiagnostic[]): Outcome {
  let outcome: Outcome = 'success';
  for (const diagnostic of diagnostics) {
    if (diagnostic.effectiveLevel !== 'error') {
      continue;
    }
    outcome = SOURCE_ERROR_CLASSES.has(classOf(diagnostic.code)) ? 'source-error' : 'tool-error';
    // Source errors dominate: once seen, a later tool error does not downgrade.
    if (outcome === 'source-error') {
      return 'source-error';
    }
  }
  return outcome;
}
