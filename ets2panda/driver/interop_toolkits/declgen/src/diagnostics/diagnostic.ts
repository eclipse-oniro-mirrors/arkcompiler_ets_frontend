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

/**
 * The canonical diagnostic model. Zero dependencies by design: every part of
 * declgen (dynamic stages, static workers, the runner, the CLI) produces this
 * one shape, and the emitters render it.
 *
 * Constraints:
 * - MUST stay JSON-serializable: worker IPC carries these as payloads.
 * - `code` and `name` are the dual identity from the registry
 *   (diagnostics/diagnostics.yaml); `severity` is the *native* level which
 *   the severity policy may override at drain time.
 */

export type DiagnosticSeverity = 'error' | 'warning' | 'info';

/**
 * Error class of a code, derived from its digits 4-5 (0-indexed 3..4).
 *   00=undefined 01=dependency 02=script 03=configuration 04=resource
 *   05=syntax 06=limit 07=permission 08=operation 1x=custom
 */
export type DiagnosticClass =
  | 'undefined'
  | 'dependency'
  | 'script'
  | 'configuration'
  | 'resource'
  | 'syntax'
  | 'limit'
  | 'permission'
  | 'operation'
  | `custom${string}`;

export interface DiagnosticRange {
  fileName: string;
  start?: number;
  length?: number;
  line?: number;
  column?: number;
}

export interface DiagnosticRelatedInformation {
  message: string;
  range?: DiagnosticRange;
}

export interface Diagnostic {
  readonly code: string;
  readonly name: string;
  readonly severity: DiagnosticSeverity;
  readonly category: string;
  readonly producer: string;
  readonly message: string;
  readonly suggestion?: string;
  readonly range?: DiagnosticRange;
  readonly related?: readonly DiagnosticRelatedInformation[];
  readonly metadata?: Readonly<Record<string, string | number | boolean | undefined>>;
}

/** A diagnostic with its policy-resolved level. Produced by `drain()`. */
export interface EffectiveDiagnostic extends Diagnostic {
  readonly effectiveLevel: DiagnosticSeverity;
  readonly overridden: boolean;
}
