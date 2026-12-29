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

import { ConfigError } from './errors';
import type { DiagnosticEngine } from '../../diagnostics';
import { isProjectRoot, PROJECT_FILE, resolveFrom } from './paths';

export interface RunContext {
  readonly cwd: string;
  /** Main-thread diagnostic collector for the current command, including worker events. */
  readonly diagnostics?: DiagnosticEngine;
}

export interface GlobalFlags {
  readonly verbose: number;
  readonly quiet: boolean;
  readonly dryRun: boolean;
}

/** Commander option value collector for repeatable options. */
export function collectOption(value: string, previous: string[] | undefined): string[] {
  return (previous ?? []).concat(value);
}

export function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const result: string[] = [];
  for (const item of value) {
    if (typeof item === 'string') {
      result.push(item);
    }
  }
  return result;
}

/** Raw `--entry-module` value. An omitted (or empty) option lets add select each file's owner. */
export function entryModuleOption(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * Raw `--product` value. An omitted (or empty) option is `undefined` =
 * unspecified: the effective product is the view-selection layer's business
 * (the plan displays `default` for it).
 */
export function productOption(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** `--target` value; an omitted (or empty) option selects all targets. */
export function targetOption(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** `--project-dir` value; an omitted (or empty) option falls back to the cwd. */
export function projectDirOption(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * Effective project root for a run: the `--project-dir` value when given
 * (resolved against the cwd; it must be an ArkTS project root), otherwise the
 * cwd when it is one, otherwise `undefined` (no project context).
 */
function resolveProjectRoot(context: RunContext, projectDir?: string): string | undefined {
  if (projectDir !== undefined) {
    const root = resolveFrom(context.cwd, projectDir);
    if (!isProjectRoot(root)) {
      throw new ConfigError(
        `'${root}' is not an ArkTS project root`,
        `--project-dir must name the directory that contains '${PROJECT_FILE}'`,
      );
    }
    return root;
  }
  return isProjectRoot(context.cwd) ? context.cwd : undefined;
}

/** Every command runs against an ArkTS project, so it needs the root. */
export function requireProjectRoot(context: RunContext, projectDir?: string): string {
  const root = resolveProjectRoot(context, projectDir);
  if (root === undefined) {
    throw new ConfigError(
      `'${context.cwd}' is not an ArkTS project root`,
      `run from the directory that contains '${PROJECT_FILE}', or pass --project-dir`,
    );
  }
  return root;
}
