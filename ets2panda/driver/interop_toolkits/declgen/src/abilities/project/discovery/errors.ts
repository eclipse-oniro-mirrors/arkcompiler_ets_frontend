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
 * The model layer's error vocabulary (project.discovery.prompt.md,
 * architecture): the aggregate findings of the project model load.
 *
 * Two tiers by design: the manifest loaders throw their own simple internal
 * errors (an Error subclass carrying the file path — the four *LoadError
 * classes stay co-located with their only throw sites in manifests.ts); the
 * assembly and the resolution stage convert those and every structural problem
 * they find into ModelFinding entries, and the assembly fails closed
 * with ModelFindingsError once anything was collected.
 *
 * Presentation stays out on purpose: no diagnostic codes, no rendering, no
 * exit codes — that territory belongs to src/diagnostics/ and
 * src/cli/errors.ts; the call site turns findings into diagnostics.
 *
 * The extraction helpers are duck-typed on purpose: errors raised by node
 * core modules come from another realm under jest's sandbox and fail
 * `instanceof Error`.
 */

/** One aggregated problem found while modeling the project (or its SDK). */
export interface ModelFinding {
  /** Human-readable description; the call site turns it into a diagnostic. */
  readonly message: string;
  /** The file or directory the problem is about, when there is one. */
  readonly filePath?: string;
}

/** A modeling stage collected one or more findings; the result is not returned. */
export class ModelFindingsError extends Error {
  constructor(
    /** Every aggregated finding, in discovery order. */
    readonly findings: readonly ModelFinding[],
  ) {
    super(`The project model could not be loaded (${findings.length} finding(s)); the first: ${findings[0]?.message}`);
    this.name = 'ModelFindingsError';
  }
}

/** The error's message, duck-typed: node core errors come from another realm under jest's sandbox. */
export function errorMessage(err: unknown): string {
  const message = (err as { readonly message?: unknown } | null | undefined)?.message;
  return typeof message === 'string' ? message : String(err);
}

/** The internal error's file path, when it carries one. */
export function errorFilePath(err: unknown): string | undefined {
  const filePath = (err as { readonly filePath?: unknown } | null | undefined)?.filePath;
  return typeof filePath === 'string' ? filePath : undefined;
}

/** Converts a plain internal load error into an aggregated finding. */
export function findingFromError(err: unknown): ModelFinding {
  return { message: errorMessage(err), filePath: errorFilePath(err) };
}
