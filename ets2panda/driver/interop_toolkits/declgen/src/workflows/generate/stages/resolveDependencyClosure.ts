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
import * as dependencyAnalysis from '../../../abilities/dependency-analysis';
import { COMPILER_CONFIGS_ARTIFACT, DEPENDENCY_CLOSURES_ARTIFACT, ENTRIES_ARTIFACT } from './stageArtifacts';
import { measureStage } from '../../../infrastructure/stageTiming';

/** Resolves dynamic and static dependencies independently for each target. */
export function createResolveDependencyClosureStage(): common.framework.pipeline.ProvidedStage<
  Context,
  readonly [typeof ENTRIES_ARTIFACT, typeof COMPILER_CONFIGS_ARTIFACT],
  typeof DEPENDENCY_CLOSURES_ARTIFACT
> {
  return common.framework.pipeline.Stage.start<Context>('resolve-dependency-closure')
    .requires(ENTRIES_ARTIFACT, COMPILER_CONFIGS_ARTIFACT)
    .use('resolve-target-dependency-closures', {
      inputs: [],
      run: async (scope): Promise<ReadonlyMap<string, readonly string[]>> =>
        measureStage('resolve-dependency-closure', async () => {
          const entries = scope.get(ENTRIES_ARTIFACT);
          const configs = scope.get(COMPILER_CONFIGS_ARTIFACT);
          const tasks: dependencyAnalysis.TargetDependencyTask[] = [];
          for (const targetName of scope.context.plan.targets) {
            const targetEntries = entries.get(targetName);
            const targetConfigs = configs.get(targetName);
            if (targetEntries === undefined || targetConfigs === undefined) {
              throw new common.errors.InternalError(`Missing entries or compiler configs for target '${targetName}'`);
            }
            tasks.push({
              targetName,
              targetLayout: scope.context.cacheLayout.target(targetName),
              entries: targetEntries,
              configs: targetConfigs,
            });
          }
          return dependencyAnalysis.resolveDependencyClosures(scope.context.plan, tasks, scope.context.workers);
        }),
    })
    .provides(DEPENDENCY_CLOSURES_ARTIFACT, {
      build: (_scope, outputs): ReadonlyMap<string, readonly string[]> => outputs['resolve-target-dependency-closures'],
    });
}
