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
 * The registry entry shape and its constructor, shared by the generated data
 * table (codes.generated.ts) and the runtime lookups (codes.ts). Kept in a
 * dedicated module so the generated file never imports the file that imports
 * it back (no cycle).
 */

import type { DiagnosticSeverity } from './diagnostic';

export interface CodeEntry {
  readonly code: string;
  readonly name: string;
  readonly severity: DiagnosticSeverity;
  readonly category: string;
  readonly producer: string;
  readonly message: (...args: never[]) => string;
  readonly suggestion?: string;
}

/**
 * A retired identity. Code and name only: the runtime just needs to
 * recognize and refuse them (never reused). Context — why, when, successor —
 * lives in the YAML comments next to the graveyard entry.
 */
export interface GraveyardEntry {
  readonly code: string;
  readonly name: string;
}

/**
 * Construct a registry entry. Generic over the message signature so the
 * generated constants keep their concrete parameter types (compile-time
 * checked call sites); widening to the erased `CodeEntry` happens where the
 * heterogeneous list is built (`ENTRIES`).
 */
export function def<Args extends unknown[]>(
  code: string,
  name: string,
  severity: DiagnosticSeverity,
  category: string,
  producer: string,
  message: (...args: Args) => string,
  options?: { suggestion?: string },
): TypedCodeEntry<Args> {
  return { code, name, severity, category, producer, message, suggestion: options?.suggestion };
}

/** A registry entry whose message keeps its concrete parameter types. */
export interface TypedCodeEntry<Args extends unknown[]> extends Omit<CodeEntry, 'message'> {
  message: (...args: Args) => string;
}
