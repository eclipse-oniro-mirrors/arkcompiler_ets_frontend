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

import type { Context } from '../context';
import * as common from '@interop-toolkits/common';
import * as declarationPlanning from '../../../abilities/declaration-planning';
import * as dependencyAnalysis from '../../../abilities/dependency-analysis';
import { generateDeclarations, type TargetGenerationTask } from '../generationScheduler';
import { DEDUPLICATED_CLOSURES_ARTIFACT, GENERATION_ARTIFACT } from './stageArtifacts';
import { measureStage } from '../../../infrastructure/stageTiming';

/** Generates declarations for each target, with static before dynamic inside a target. */
export function createGenerateDeclarationsStage(): common.framework.pipeline.ProvidedStage<
  Context,
  readonly [typeof DEDUPLICATED_CLOSURES_ARTIFACT],
  typeof GENERATION_ARTIFACT
> {
  return common.framework.pipeline.Stage.start<Context>('generate-declarations')
    .requires(DEDUPLICATED_CLOSURES_ARTIFACT)
    .use('generate-target-declarations', {
      inputs: [],
      run: async (scope): Promise<void> =>
        measureStage('generate-declarations', async () => {
          const closures = scope.get(DEDUPLICATED_CLOSURES_ARTIFACT);
          const { plan, cacheLayout, workers } = scope.context;
          // CLI requests select one configuration root or explicit files, never the whole project.
          const declarations = declarationPlanning.createDeclarationPlan(
            plan,
            closures,
            dependencyAnalysis.createSourceIndex(plan.projectMetadata),
            'partial',
          );
          const tasks: TargetGenerationTask[] = declarations.targets.map(({ target, artifacts }) => ({
            targetLayout: cacheLayout.target(target),
            artifacts,
          }));
          await generateDeclarations(plan, tasks, workers);
        }),
    })
    .provides(GENERATION_ARTIFACT, {
      build: (): void => undefined,
    });
}
