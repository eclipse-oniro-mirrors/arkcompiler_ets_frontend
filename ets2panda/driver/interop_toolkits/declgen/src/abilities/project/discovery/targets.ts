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
 * The per-target source-root table of a module (project.discovery.prompt.md,
 * targets stage). Mechanical facts from the module-level build-profile: every
 * declared target gets a row with its variant roots first and the src/main
 * fallback after them; the built-in default and ohosTest rows always exist so
 * every collected source has a target to belong to; the ohosTest root is the
 * fixed convention root and is not sourceRoots-configurable.
 */

import * as path from 'node:path';

import type { ModuleBuildProfile } from './manifests';
import type { TargetInfo } from '../model/projectMetadata';

/** The built-in default target. */
export const DEFAULT_TARGET = 'default';

/** The built-in test target. */
export const TEST_TARGET = 'ohosTest';

/** The implicit fallback source root of every non-test target. */
export const DEFAULT_SOURCE_ROOT = 'src/main';

/** The fixed convention source root of the test target. */
export const TEST_SOURCE_ROOT = 'src/ohosTest';

/** Builds the target table of a module from its module-level build profile. */
export function buildTargetTable(buildProfile: ModuleBuildProfile): readonly TargetInfo[] {
  const rows = new Map<string, TargetInfo>();
  for (const target of buildProfile.targets ?? []) {
    rows.set(target.name, {
      name: target.name,
      sourceRoots: target.name === TEST_TARGET ? [TEST_SOURCE_ROOT] : variantRoots(target.source?.sourceRoots),
      isTest: target.name === TEST_TARGET,
      runtimeOS: target.runtimeOS,
    });
  }
  if (!rows.has(DEFAULT_TARGET)) {
    rows.set(DEFAULT_TARGET, { name: DEFAULT_TARGET, sourceRoots: [DEFAULT_SOURCE_ROOT], isTest: false });
  }
  if (!rows.has(TEST_TARGET)) {
    rows.set(TEST_TARGET, { name: TEST_TARGET, sourceRoots: [TEST_SOURCE_ROOT], isTest: true });
  }
  return [...rows.values()];
}

/** Normalizes the declared variant roots and appends the src/main fallback. */
function variantRoots(declared: readonly string[] | undefined): readonly string[] {
  const roots: string[] = [];
  for (const root of declared ?? []) {
    const normalized = normalizeRoot(root);
    if (normalized !== '' && !roots.includes(normalized)) {
      roots.push(normalized);
    }
  }
  if (!roots.includes(DEFAULT_SOURCE_ROOT)) {
    roots.push(DEFAULT_SOURCE_ROOT);
  }
  return roots;
}

/** Normalizes a declared root to a module-root-relative posix path. */
function normalizeRoot(root: string): string {
  return path.posix.normalize(root.replaceAll('\\', '/')).replace(/^\.\//, '').replace(/\/+$/, '');
}
