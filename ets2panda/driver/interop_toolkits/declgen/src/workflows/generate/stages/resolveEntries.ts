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
import * as entryResolution from '../../../abilities/entry-resolution';
import type { Context } from '../context';
import { measureStage } from '../../../infrastructure/stageTiming';
import { ENTRIES_ARTIFACT } from './stageArtifacts';

/** Resolves the deduplicated entry files belonging to each selected target. */
export function createResolveEntriesStage(): common.framework.pipeline.ProvidedStage<
  Context,
  readonly [],
  typeof ENTRIES_ARTIFACT
> {
  return common.framework.pipeline.Stage.start<Context>('resolve-entries')
    .use('resolve-target-entries', {
      inputs: [],
      run: ({ context: { plan, workers } }): ReadonlyMap<string, entryResolution.TargetEntries> =>
        measureStage('resolve-entries', () => {
          const entries = entryResolution.resolveTargetEntries(plan, plan.projectMetadata.sources);
          // Overlap dependency worker startup with config preparation only when there is work.
          for (const entry of entries.values()) {
            if (entry.staticFiles.length || entry.dynamicFiles.length) {
              workers.dependency();
              break;
            }
          }
          return entries;
        }),
    })
    .provides(ENTRIES_ARTIFACT, {
      build: (_scope, outputs): ReadonlyMap<string, entryResolution.TargetEntries> => outputs['resolve-target-entries'],
    });
}
