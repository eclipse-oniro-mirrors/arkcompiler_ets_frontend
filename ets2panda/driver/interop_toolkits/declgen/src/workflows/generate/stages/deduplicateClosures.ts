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
import * as declarationPlanning from '../../../abilities/declaration-planning';
import type { Context } from '../context';
import { measureStage } from '../../../infrastructure/stageTiming';
import { DEDUPLICATED_CLOSURES_ARTIFACT, DEPENDENCY_CLOSURES_ARTIFACT } from './stageArtifacts';

export function createDeduplicateClosuresStage(): common.framework.pipeline.ProvidedStage<
  Context,
  readonly [typeof DEPENDENCY_CLOSURES_ARTIFACT],
  typeof DEDUPLICATED_CLOSURES_ARTIFACT
> {
  return common.framework.pipeline.Stage.start<Context>('deduplicate-closures')
    .requires(DEPENDENCY_CLOSURES_ARTIFACT)
    .use('deduplicate-target-closures', {
      inputs: [],
      run: (scope): Awaited<ReturnType<typeof declarationPlanning.deduplicateTargetClosures>> =>
        measureStage('deduplicate-closures', () =>
          declarationPlanning.deduplicateTargetClosures(scope.get(DEPENDENCY_CLOSURES_ARTIFACT)),
        ),
    })
    .provides(DEDUPLICATED_CLOSURES_ARTIFACT, {
      build: (_scope, outputs): ReadonlyMap<string, readonly string[]> => outputs['deduplicate-target-closures'],
    });
}
