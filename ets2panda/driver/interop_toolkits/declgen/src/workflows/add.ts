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

import * as path from 'node:path';

import * as interopConfigAbility from '../abilities/interop-config';
import * as projectAbility from '../abilities/project';
import type { GenerateWorkflow } from './generate';
import type { GenerationPlan } from '../shared/generationPlan';

export interface AddOptions extends interopConfigAbility.AddOptions {
  readonly generate: boolean;
}

/** Composes add and its optional declaration-generation use case. */
export async function runAddWorkflow(
  options: AddOptions,
  cwd: string,
  projectRoot: string,
  dryRun: boolean,
  generation: Pick<GenerateWorkflow, 'run'>,
  onPrepared: (result: Omit<interopConfigAbility.AddResult, 'commit'>) => void,
): Promise<GenerationPlan | undefined> {
  const model = await projectAbility.loadProjectMetadata(projectRoot);
  projectAbility.validateProjectSelection(options, model);
  const result = await interopConfigAbility.addInteropEntries({ ...options, projectDir: projectRoot }, cwd, model);
  onPrepared(result);
  if (!dryRun) {
    await result.commit();
  }
  if (!options.generate) {
    return undefined;
  }
  return generation.run(projectRoot, options, { files: resolveGenerationEntryFiles(options.files, cwd) }, dryRun);
}

function resolveGenerationEntryFiles(files: readonly string[], cwd: string): string[] {
  return [...new Set(files.map((file) => path.resolve(cwd, file)))];
}
