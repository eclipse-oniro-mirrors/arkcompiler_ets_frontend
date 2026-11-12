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

import * as projectAbility from '../../abilities/project';
import * as entryResolution from '../../abilities/entry-resolution';
import type { GenerationPlan } from '../../shared/generationPlan';

export type { GenerationPlan } from '../../shared/generationPlan';

export interface GenerationPlanOptions {
  readonly product?: string;
  readonly target?: string;
}

export async function prepareGenerationPlan(
  options: GenerationPlanOptions,
  projectRoot: string,
  entryFiles: readonly string[],
  entryModules: readonly string[],
): Promise<GenerationPlan> {
  const model = await projectAbility.loadProjectMetadata(projectRoot);
  projectAbility.validateProjectSelection(options, model);
  for (const name of entryModules) {
    projectAbility.resolveModuleName(name, model);
  }
  const sdk = await projectAbility.selectProjectSdk(model, options.product);
  return createGenerationPlan(model, sdk, options.target, {
    entryFiles,
    entryModules,
    buildOption: { stripInteropMapping: false },
  });
}

export async function prepareConfiguredGenerationPlan(
  options: GenerationPlanOptions,
  projectRoot: string,
  configRootModule: string,
): Promise<GenerationPlan> {
  const model = await projectAbility.loadProjectMetadata(projectRoot);
  projectAbility.validateProjectSelection(options, model);
  const configRoot = projectAbility.resolveModuleName(configRootModule, model);
  const sdk = await projectAbility.selectProjectSdk(model, options.product);
  const entries = await entryResolution.resolveConfiguredGenerationEntries(configRoot, model);
  return createGenerationPlan(model, sdk, options.target, entries);
}

function createGenerationPlan(
  model: projectAbility.ProjectMetadata,
  sdk: projectAbility.ProjectSdk,
  target: string | undefined,
  entries: entryResolution.ResolvedGenerationEntries,
): GenerationPlan {
  return {
    entryFiles: [...new Set(entries.entryFiles)],
    entryModules: [...new Set(entries.entryModules)],
    buildOption: entries.buildOption,
    product: sdk.product,
    sdk,
    projectMetadata: model,
    targets: projectAbility.resolveTargetNames(target, model),
  };
}
