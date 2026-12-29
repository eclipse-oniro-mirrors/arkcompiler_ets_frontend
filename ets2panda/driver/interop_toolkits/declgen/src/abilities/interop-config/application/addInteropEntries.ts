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

import { promises as fs } from 'node:fs';
import * as path from 'node:path';

import * as projectAbility from '../../project';
import {
  collectAdditions,
  createConfigContent,
  resolveAddedFile,
  validateDependencyScope,
  InteropConfigRuleError,
} from '../domain/interopConfigRules';
import type { AddedFile } from '../domain/interopConfigRules';
import { updateInteropConfigContent } from '../domain/interopConfigEditor';
import { nodeInteropConfigStore } from '../infrastructure/nodeInteropConfigStore';
import type { InteropConfigStore } from './interopConfigStore';

const CONFIG_FILE = 'interop-config.json5';

export interface AddOptions {
  readonly files: readonly string[];
  readonly entryModule?: string;
  readonly product?: string;
  readonly target?: string;
  readonly projectDir?: string;
}

export interface AddConfigUpdate {
  readonly module: projectAbility.ModuleMetadata;
  readonly fileCount: number;
  readonly configPath: string;
}

export interface AddResult {
  readonly updates: readonly AddConfigUpdate[];
  readonly fileCount: number;
  readonly projectRoot: string;
  readonly product?: string;
  readonly target?: string;
  readonly commit: () => Promise<void>;
}

interface ModuleFiles {
  readonly module: projectAbility.ModuleMetadata;
  readonly files: readonly AddedFile[];
}

interface PendingConfigUpdate extends AddConfigUpdate {
  readonly content: string;
}

/** Coordinates configuration updates from a prepared project model. */
export async function addInteropEntries(
  options: AddOptions,
  cwd: string,
  model: projectAbility.ProjectMetadata,
  store: InteropConfigStore = nodeInteropConfigStore,
): Promise<AddResult> {
  const files = await resolveAddedFiles(options.files, cwd, model);
  const requestedEntry =
    options.entryModule === undefined ? undefined : projectAbility.resolveModuleName(options.entryModule, model);
  if (requestedEntry !== undefined) {
    validateDependencyScope(files, requestedEntry, model);
  }
  const targets = selectConfigTargets(files, requestedEntry);

  // Prepare every document before committing any of them. A validation error
  // in a later module therefore cannot leave an earlier module updated.
  const pending: PendingConfigUpdate[] = [];
  for (const target of targets) {
    const configPath = path.join(target.module.rootDir, CONFIG_FILE);
    const existing = await store.read(configPath, target.module.packageName);
    const additions = collectAdditions(existing?.config, target.module, target.files);
    const content =
      existing === undefined ? createConfigContent(additions) : updateInteropConfigContent(existing.content, additions);
    pending.push({ module: target.module, fileCount: target.files.length, configPath, content });
  }

  return {
    updates: pending.map((update) => ({
      module: update.module,
      fileCount: update.fileCount,
      configPath: update.configPath,
    })),
    fileCount: files.length,
    projectRoot: options.projectDir as string,
    product: options.product,
    target: options.target,
    commit: async (): Promise<void> => {
      // Each document is atomic; a multi-document commit is deliberately sequential.
      for (const update of pending) {
        await store.writeAtomic(update.configPath, update.content);
      }
    },
  };
}

function selectConfigTargets(
  files: readonly AddedFile[],
  requestedEntry: projectAbility.ModuleMetadata | undefined,
): ModuleFiles[] {
  if (requestedEntry !== undefined) {
    return [{ module: requestedEntry, files }];
  }
  const groups = new Map<string, { module: projectAbility.ModuleMetadata; files: AddedFile[] }>();
  for (const file of files) {
    const group = groups.get(file.owner.packageName) ?? { module: file.owner, files: [] };
    group.files.push(file);
    groups.set(file.owner.packageName, group);
  }
  return [...groups.values()];
}

async function resolveAddedFiles(
  inputs: readonly string[],
  cwd: string,
  model: projectAbility.ProjectMetadata,
): Promise<readonly AddedFile[]> {
  const files = new Map<string, AddedFile>();
  for (const input of inputs) {
    const absolutePath = path.resolve(cwd, input);
    let stats;
    try {
      stats = await fs.stat(absolutePath);
    } catch {
      throw new InteropConfigRuleError(
        `input file '${input}' cannot be accessed`,
        'pass an existing, readable source file',
      );
    }
    if (!stats.isFile()) {
      throw new InteropConfigRuleError(`input path '${input}' is not a regular file`);
    }
    const file = await resolveAddedFile(input, absolutePath, model);
    files.set(absolutePath, file);
  }
  return [...files.values()];
}
