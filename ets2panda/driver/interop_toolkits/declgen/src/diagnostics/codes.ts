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
 * The diagnostic registry runtime: lookup indexes, spec parsing, class
 * derivation. The DATA lives in codes.generated.ts (generated from
 * diagnostics/diagnostics.yaml by the framework — never hand-edited).
 *
 * Code format: 8-digit numeric, fixed length.
 *   Digits 1-3: subsystem code — 120 = DECLGEN
 *   Digits 4-5: error class — 00=undefined 01=dependency 02=script
 *               03=configuration 04=resource 05=syntax 06=limit
 *               07=permission 08=operation 1x=custom
 *   Digits 6-8: extension code — 000=undefined, 001+ custom per class
 *
 * Lifecycle discipline (enforced by the framework validator):
 *   - append at the tail, take the next-in-sequence code within the class
 *   - removals go to the graveyard; codes and names are never reused
 *   - see DIAGNOSTICS_DESIGN.md §4.5
 */

import type { DiagnosticClass } from './diagnostic';
import { ENTRIES, GRAVEYARD } from './codes.generated';
import type { CodeEntry, GraveyardEntry } from './codeEntry';

export type { CodeEntry, GraveyardEntry };
export { def } from './codeEntry';

export { GRAVEYARD };

/** The DECLGEN subsystem code: digits 1-3 of every diagnostic code. */
export const SUBSYSTEM_CODE = '120';

/** The controlled category vocabulary; new categories register here first. */
const CATEGORIES: readonly string[] = [
  'unsupported-interop-scenario',
  'interop-tags',
  'unsafe-transform',
  'semantic-change',
  'internal',
  'worker',
  'interop-config',
  'static-generation',
  'tsc',
  'project-model',
];

const CLASS_DIGITS: Readonly<Record<string, Exclude<DiagnosticClass, `custom${string}`>>> = {
  '00': 'undefined',
  '01': 'dependency',
  '02': 'script',
  '03': 'configuration',
  '04': 'resource',
  '05': 'syntax',
  '06': 'limit',
  '07': 'permission',
  '08': 'operation',
};

/** All valid class digit pairs (including the 1x custom range). */
const ALL_CLASS_DIGITS: ReadonlySet<string> = new Set([
  ...Object.keys(CLASS_DIGITS),
  ...Array.from({ length: 10 }, (_, i) => `1${i}`),
]);

/** Class keyword → DiagnosticClass, for `--diagnostic level=<keyword>` specs. */
const CLASS_KEYWORDS: Readonly<Record<string, DiagnosticClass>> = ((): Record<string, DiagnosticClass> => {
  const keywords: Record<string, DiagnosticClass> = {};
  for (const [digits, className] of Object.entries(CLASS_DIGITS)) {
    keywords[className] = className;
    keywords[digits] = className;
  }
  for (let i = 0; i <= 9; i++) {
    const digits = `1${i}`;
    keywords[`custom${digits}`] = `custom${digits}` as DiagnosticClass;
  }
  return keywords;
})();

const byCode = new Map<string, CodeEntry>(ENTRIES.map((entry: CodeEntry) => [entry.code, entry]));
const byName = new Map<string, CodeEntry>(ENTRIES.map((entry: CodeEntry) => [entry.name, entry]));

/** Derive the error class from digits 4-5 (0-indexed 3..4) of the 8-digit code. */
export function classOf(code: string): DiagnosticClass {
  if (!isValidCode(code)) {
    throw new Error(`invalid diagnostic code: ${code}`);
  }
  const digits = code.substring(3, 5);
  return CLASS_DIGITS[digits] ?? (`custom${digits}` as DiagnosticClass);
}

/** Whether the string is a valid 8-digit DECLGEN diagnostic code. */
export function isValidCode(code: string): boolean {
  return /^\d{8}$/.test(code) && code.startsWith(SUBSYSTEM_CODE) && ALL_CLASS_DIGITS.has(code.substring(3, 5));
}

export function entryByCode(code: string): CodeEntry | undefined {
  return byCode.get(code);
}

export function entryByName(name: string): CodeEntry | undefined {
  return byName.get(name);
}

export function entries(): readonly CodeEntry[] {
  return ENTRIES;
}

export function categories(): readonly string[] {
  return CATEGORIES;
}

/** What a severity-rule spec resolved to. */
export type ParsedSpec =
  | { kind: 'code'; code: string }
  | { kind: 'name'; name: string }
  | { kind: 'category'; category: string }
  | { kind: 'class'; class: DiagnosticClass }
  | { kind: 'warnings' }
  | { kind: 'all' };

/**
 * Resolve a spec string (the right-hand side of `--diagnostic level=spec`).
 * Order: name → code → category → class keyword → pseudo-spec.
 * Throws `UnknownSpecError` on no match or ambiguity; graveyard hits get a
 * dedicated message pointing at the removal.
 */
export function parseSpec(spec: string): ParsedSpec {
  if (spec === 'warnings') {
    return { kind: 'warnings' };
  }
  if (spec === 'all') {
    return { kind: 'all' };
  }
  const classKeyword = CLASS_KEYWORDS[spec];
  if (classKeyword !== undefined) {
    return { kind: 'class', class: classKeyword };
  }
  const asName = byName.get(spec);
  if (asName !== undefined) {
    return { kind: 'name', name: spec };
  }
  if (isValidCode(spec)) {
    const retired = GRAVEYARD.find((entry) => entry.code === spec || entry.name === spec);
    if (retired !== undefined) {
      throw new UnknownSpecError(
        spec,
        `${retired.code} (${retired.name}) was removed; see diagnostics/diagnostics.yaml`,
      );
    }
    if (byCode.has(spec)) {
      return { kind: 'code', code: spec };
    }
  }
  if (CATEGORIES.includes(spec)) {
    return { kind: 'category', category: spec };
  }
  const retiredByName = GRAVEYARD.find((entry) => entry.name === spec);
  if (retiredByName !== undefined) {
    throw new UnknownSpecError(
      spec,
      `${retiredByName.code} (${retiredByName.name}) was removed; see diagnostics/diagnostics.yaml`,
    );
  }
  throw new UnknownSpecError(spec);
}

/** An unresolvable or retired spec. The CLI maps this to a usage error (exit 2). */
export class UnknownSpecError extends Error {
  constructor(
    readonly spec: string,
    readonly detail?: string,
  ) {
    super(detail !== undefined ? `unknown diagnostic spec '${spec}': ${detail}` : `unknown diagnostic spec '${spec}'`);
    this.name = 'UnknownSpecError';
  }
}
