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
import type * as projectAbility from '../project';

interface EntrySelection {
  readonly entryFiles: readonly string[];
  readonly entryModules: readonly string[];
  readonly targets: readonly string[];
}

export interface TargetEntries {
  readonly staticFiles: readonly string[];
  readonly dynamicFiles: readonly string[];
}

/** Uses the discovered source ownership and language instead of rescanning target directories. */
export function resolveTargetEntries(
  selection: EntrySelection,
  sources: projectAbility.ProjectMetadata['sources'],
): ReadonlyMap<string, TargetEntries> {
  return new Map(selection.targets.map((target) => [target, resolveTarget(target, selection, sources)]));
}

function resolveTarget(
  target: string,
  selection: EntrySelection,
  sources: projectAbility.ProjectMetadata['sources'],
): TargetEntries {
  const staticFiles = new Set<string>();
  const dynamicFiles = new Set<string>();
  selection.entryFiles
    .map((file) => findSource(sources, common.fileUtils.normalizePath(file)))
    .filter((source): source is projectAbility.SourceFile => source !== undefined)
    .filter((source) => source.targets.includes(target))
    .forEach((source) => addSource(source, staticFiles, dynamicFiles));
  selection.entryModules
    .flatMap((module) => sources.get(module) ?? [])
    .filter((source) => source.targets.includes(target))
    .forEach((source) => addSource(source, staticFiles, dynamicFiles));
  return { staticFiles: [...staticFiles], dynamicFiles: [...dynamicFiles] };
}

function findSource(
  sources: projectAbility.ProjectMetadata['sources'],
  filePath: string,
): projectAbility.SourceFile | undefined {
  for (const moduleSources of sources.values()) {
    const source = moduleSources.find((candidate) => candidate.path === filePath);
    if (source !== undefined) {
      return source;
    }
  }
  return undefined;
}

function addSource(source: projectAbility.SourceFile, staticFiles: Set<string>, dynamicFiles: Set<string>): void {
  if (source.language === common.fileUtils.Language.STATIC) {
    staticFiles.add(source.path);
    return;
  }
  dynamicFiles.add(source.path);
}
