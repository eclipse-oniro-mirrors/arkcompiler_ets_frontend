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
 * The error → diagnostic bridge for the runner path. Replaces the former
 * renderDeclgenError: classification still happens per error type, but the
 * output is Diagnostic objects reported into the engine instead of rendered
 * text. The mapping never stays silent — an unknown user error is a tool
 * defect and is reported as one.
 *
 * This is also the call site the project model's charter points at
 * (src/project/errors.ts): findings carry no presentation, the call site
 * turns them into diagnostics. Model-load failures bridge here under the
 * single `invalid-project-model` identity.
 */

import { SentinelNotConfiguredError, WorkerTaskFailure } from './errors';
import * as common from '@interop-toolkits/common';

import * as projectAbility from '../abilities/project';
import type { Diagnostic } from './diagnostic';
import * as codes from './codes';

/** Report the diagnostic equivalent of a caught error into the engine. */
export function reportErrorAsDiagnostics(error: unknown, report: (diagnostic: Diagnostic) => void): void {
  for (const diagnostic of errorToDiagnostics(error)) {
    report(diagnostic);
  }
}

/** Map a caught error onto diagnostics. Pure; exposed for tests. */
export function errorToDiagnostics(error: unknown): readonly Diagnostic[] {
  if (error instanceof projectAbility.ModelFindingsError) {
    return error.findings.map((finding) => projectModelDiagnostic(finding));
  }
  if (error instanceof projectAbility.AppJsonLoadError || error instanceof projectAbility.BuildProfileLoadError) {
    return [projectModelDiagnostic(projectAbility.findingFromError(error))];
  }
  if (error instanceof common.errors.InternalError) {
    return [fromEntry(codes.entryByName('declgen-internal-error')!, error.message)];
  }
  if (error instanceof common.errors.AggregateUserError) {
    return error.errors.flatMap((inner) => errorToDiagnostics(inner));
  }
  if (error instanceof common.errors.UserError) {
    const entry = mappedEntryFor(error);
    if (entry !== undefined) {
      return [userErrorDiagnostic(entry, error.errorMessage)];
    }
    // No mapping: report as internal instead of staying silent. An unknown
    // user error is a tool defect (a raised error without a code mapping).
    return [userErrorDiagnostic(codes.entryByName('unmapped-user-error')!, error.errorMessage)];
  }
  if (error instanceof WorkerTaskFailure) {
    // P3: the payloads are canonical Diagnostics (the engine is the
    // authority); pass them straight through.
    return [...error.failures];
  }
  const message = error instanceof Error ? error.message : String(error);
  return [fromEntry(codes.entryByName('unexpected-error')!, message)];
}

/** Error codes are subsystem-scoped: each user error type maps to its code. */
function mappedEntryFor(error: common.errors.UserError): codes.CodeEntry | undefined {
  if (error instanceof common.interopConfig.InteropConfigError) {
    return codes.entryByName('invalid-interop-config');
  }
  if (error instanceof SentinelNotConfiguredError) {
    return codes.entryByName('invalid-interop-config');
  }
  return undefined;
}

/** Preserve the actionable context carried by common UserError values. */
function userErrorDiagnostic(entry: codes.CodeEntry, error: common.errors.ErrorMessage): Diagnostic {
  const description = [error.description, error.cause].filter((part) => part !== undefined && part !== '').join(': ');
  const suggestion = error.solutions?.filter((solution) => solution !== '').join('\n');
  return fromEntry(entry, description, { suggestion: suggestion === '' ? undefined : suggestion });
}

/**
 * One model finding as a diagnostic: the model layer owns the message
 * (pre-rendered, its charter), the registry owns the identity. The file the
 * finding points at becomes the diagnostic's location.
 */
function projectModelDiagnostic(finding: projectAbility.ModelFinding): Diagnostic {
  const entry = codes.entryByName('invalid-project-model')!;
  const extra: Partial<Pick<Diagnostic, 'suggestion' | 'range' | 'related' | 'metadata'>> =
    finding.filePath !== undefined ? { range: { fileName: finding.filePath } } : {};
  return fromEntry(entry, finding.message, extra);
}

/**
 * Build a Diagnostic from a registry entry. Every entry's message template
 * takes a single `description`/`message` string argument (see
 * diagnostics/diagnostics.yaml), so the bridge passes one string; entries
 * with richer signatures arrive with their message pre-rendered (worker
 * payloads) or get dedicated builders as they are added.
 */
function fromEntry(
  entry: codes.CodeEntry,
  description: string,
  extra?: Partial<Pick<Diagnostic, 'suggestion' | 'range' | 'related' | 'metadata'>>,
): Diagnostic {
  return {
    code: entry.code,
    name: entry.name,
    severity: entry.severity,
    category: entry.category,
    producer: entry.producer,
    message: (entry.message as (description: string) => string)(description),
    suggestion: entry.suggestion,
    ...extra,
  };
}
