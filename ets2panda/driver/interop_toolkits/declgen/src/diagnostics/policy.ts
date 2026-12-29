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
 * Severity policy (rustc -A/-W/-D analogue). Rules are (level, spec) pairs;
 * the LAST matching rule wins. Applied at drain/query time, never at report
 * time, so the native severity stays pristine for audit, `(was warning)`
 * annotations and hvigor code mapping.
 *
 * The `warnings` pseudo-spec matches NATIVE warnings only — no cascading
 * (an earlier `info=X` rule does not make X eligible for a later
 * `error=warnings`).
 */

import { classOf, parseSpec, type ParsedSpec } from './codes';
import type { Diagnostic, DiagnosticSeverity } from './diagnostic';

export type DiagnosticLevel = 'suppress' | 'info' | 'warning' | 'error';

export interface SeverityRule {
  readonly level: DiagnosticLevel;
  readonly spec: string;
}

export class SeverityPolicy {
  private readonly rules: readonly { level: DiagnosticLevel; spec: ParsedSpec }[];

  private constructor(rules: readonly { level: DiagnosticLevel; spec: ParsedSpec }[]) {
    this.rules = rules;
  }

  /** The empty policy: every diagnostic keeps its native severity. */
  static identity(): SeverityPolicy {
    return new SeverityPolicy([]);
  }

  /** Parse `["error=116010", "info=unsafe-transform"]`-style rule strings. */
  static fromRules(rules: readonly SeverityRule[]): SeverityPolicy {
    return new SeverityPolicy(rules.map((rule) => ({ level: rule.level, spec: parseSpec(rule.spec) })));
  }

  apply(diagnostic: Diagnostic): { level: DiagnosticLevel; overridden: boolean } {
    let level: DiagnosticLevel = diagnostic.severity;
    for (const rule of this.rules) {
      if (matches(rule.spec, diagnostic, level)) {
        level = rule.level;
      }
    }
    return { level, overridden: level !== diagnostic.severity };
  }
}

function matches(spec: ParsedSpec, diagnostic: Diagnostic, level: DiagnosticLevel): boolean {
  switch (spec.kind) {
    case 'code':
      return diagnostic.code === spec.code;
    case 'name':
      return diagnostic.name === spec.name;
    case 'category':
      return diagnostic.category === spec.category;
    case 'class':
      return classOf(diagnostic.code) === spec.class;
    case 'warnings':
      // Native warnings only: no cascade through earlier rules.
      return diagnostic.severity === 'warning' && level === 'warning';
    case 'all':
      return true;
  }
}

/** Map a policy level back onto the diagnostic severity vocabulary. */
export function levelToSeverity(level: DiagnosticLevel): DiagnosticSeverity | undefined {
  switch (level) {
    case 'error':
      return 'error';
    case 'warning':
      return 'warning';
    case 'info':
      return 'info';
    case 'suppress':
      return undefined;
    default:
      return level satisfies never;
  }
}
