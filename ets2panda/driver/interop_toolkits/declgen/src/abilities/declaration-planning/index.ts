/*
 * Copyright (c) 2026 Huawei Device Co., Ltd.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import * as common from '@interop-toolkits/common';

export interface PlannedArtifact {
  readonly sourcePath: string;
  readonly outputPath: string;
  readonly language: 'static' | 'dynamic';
}

export interface DeclarationPlan {
  readonly product: string;
  readonly scope: 'complete' | 'partial';
  readonly targets: readonly {
    readonly target: string;
    readonly artifacts: readonly PlannedArtifact[];
  }[];
}

type SourceIndex = Pick<
  common.fileManager.FileManager,
  'staticSourceFiles' | 'dynamicSourceFiles' | 'queryInteropDeclarationFile'
>;

/** Plan expected outputs, not just the subset that an incremental run will rewrite. */
export function createDeclarationPlan(
  selection: { readonly product: string; readonly targets: readonly string[] },
  closures: ReadonlyMap<string, readonly string[]>,
  index: SourceIndex,
  scope: DeclarationPlan['scope'],
): DeclarationPlan {
  const { staticSourceFiles, dynamicSourceFiles } = index;
  const targets = selection.targets.map((target) => {
    const files = closures.get(target);
    if (files === undefined) {
      throw new common.errors.InternalError(`Missing dependency closure for target '${target}'`);
    }
    const artifacts: PlannedArtifact[] = [];
    for (const file of files) {
      const sourcePath = common.fileUtils.normalizePath(file);
      const isStatic = staticSourceFiles.has(sourcePath);
      if (!isStatic && !dynamicSourceFiles.has(sourcePath)) {
        continue;
      }
      const outputPath = index.queryInteropDeclarationFile(sourcePath);
      if (outputPath === undefined) {
        throw new common.errors.InternalError(`Output path for ${sourcePath} not found in file manager.`);
      }
      artifacts.push({ sourcePath, outputPath, language: isStatic ? 'static' : 'dynamic' });
    }
    return { target, artifacts };
  });
  return { product: selection.product, scope, targets };
}

/** Assigns each file to the first target in deterministic order, with default first. */
export function deduplicateTargetClosures(
  closures: ReadonlyMap<string, readonly string[]>,
): ReadonlyMap<string, readonly string[]> {
  if (closures.size < 2) {
    return closures;
  }
  const targetNames = [...closures.keys()].sort((left, right) => {
    if (left === 'default') {
      return -1;
    }
    if (right === 'default') {
      return 1;
    }
    return left.localeCompare(right);
  });
  const assigned = new Set<string>();
  const result = new Map<string, readonly string[]>();
  for (const targetName of targetNames) {
    const files = (closures.get(targetName) ?? []).filter((file) => !assigned.has(file));
    for (const file of files) {
      assigned.add(file);
    }
    result.set(targetName, files);
  }
  return result;
}
