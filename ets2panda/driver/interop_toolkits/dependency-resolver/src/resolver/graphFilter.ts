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

import type * as common from '@interop-toolkits/common';
import type { DependencyNode } from './graph';
import type { PartialResolvedDependencyMap } from './partialResolver';
import { isSdkFile } from './options';

/** Removes SDK files and every edge or sentinel that points to them. */
export function withoutSdkFiles(
  nodes: ReadonlyMap<string, DependencyNode>,
  sentinels: ReadonlySet<string>,
  fileManager: common.fileManager.FileManager,
): PartialResolvedDependencyMap {
  const filtered = new Map<string, DependencyNode>();
  for (const [key, node] of nodes) {
    if (isSdkFile(fileManager, key)) {
      continue;
    }
    filtered.set(key, {
      ...node,
      dependencies: node.dependencies.filter((dependency) => !isSdkFile(fileManager, dependency)),
    });
  }
  return { nodes: filtered, sentinels: [...sentinels].filter((key) => filtered.has(key)) };
}
