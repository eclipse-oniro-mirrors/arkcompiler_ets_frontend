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
import * as compilerConfig from '../../../abilities/compiler-config';
import { COMPILER_CONFIGS_ARTIFACT } from './stageArtifacts';
import { measureStage } from '../../../infrastructure/stageTiming';

/** Generates isolated arktsconfig and tsconfig files for every selected target. */
export function createPrepareStage(): common.framework.pipeline.ProvidedStage<
  Context,
  readonly [],
  typeof COMPILER_CONFIGS_ARTIFACT
> {
  return common.framework.pipeline.Stage.start<Context>('prepare')
    .use('prepare-compiler-configs', {
      inputs: [],
      run: async (scope): Promise<ReadonlyMap<string, compilerConfig.CompilerConfigPaths>> =>
        measureStage('prepare', async () => {
          const configs = new Map<string, compilerConfig.CompilerConfigPaths>();
          for (const targetName of scope.context.plan.targets) {
            const targetLayout = scope.context.cacheLayout.target(targetName);
            const config = await compilerConfig.buildTargetCompilerConfigs(scope.context.plan, targetLayout);
            await compilerConfig.writeTargetCompilerConfigs(config);
            configs.set(targetName, config.paths);
          }
          return configs;
        }),
    })
    .provides(COMPILER_CONFIGS_ARTIFACT, {
      build: (_scope, outputs): ReadonlyMap<string, compilerConfig.CompilerConfigPaths> =>
        outputs['prepare-compiler-configs'],
    });
}
