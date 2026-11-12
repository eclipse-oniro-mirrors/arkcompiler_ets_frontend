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
import type { GenerationPlan } from '../../shared/generationPlan';
import { NodeCacheStore } from '../../infrastructure/cache';
import type { ProductCacheLayout } from './cacheLayout';
import type * as projectAbility from '../project';

/** Persist the input request, not a successful generation record. Caller holds the project lock. */
export async function writeGenerationSnapshot(plan: GenerationPlan, layout: ProductCacheLayout): Promise<void> {
  const planPath = path.join(layout.root, 'generation-plan.json');
  await new NodeCacheStore().writeAtomic(planPath, `${JSON.stringify(serializeGenerationPlan(plan), null, 2)}\n`);
}

/** The JSON form of a plan; Map/Set indexes become explicit arrays and records. */
export interface SerializedGenerationPlan extends Omit<GenerationPlan, 'projectMetadata'> {
  readonly projectMetadata: Omit<projectAbility.ProjectMetadata, 'modules' | 'dependencies' | 'sources'> & {
    readonly modules: Omit<projectAbility.ProjectMetadata['modules'], 'byPackageName'> & {
      readonly byPackageName: Record<string, projectAbility.ProjectMetadata['modules']['all'][number]>;
    };
    readonly dependencies: Omit<projectAbility.ProjectMetadata['dependencies'], 'sdkNamespaces'> & {
      readonly sdkNamespaces: Record<string, string[]>;
    };
    readonly sources: Record<
      string,
      projectAbility.ProjectMetadata['sources'] extends ReadonlyMap<string, infer Source> ? Source : never
    >;
  };
}

/** Converts the complete plan into deterministic, inspectable JSON data. */
export function serializeGenerationPlan(plan: GenerationPlan): SerializedGenerationPlan {
  const model = plan.projectMetadata;
  return {
    ...plan,
    projectMetadata: {
      ...model,
      modules: {
        ...model.modules,
        byPackageName: Object.fromEntries(model.modules.byPackageName),
      },
      dependencies: {
        ...model.dependencies,
        sdkNamespaces: Object.fromEntries(
          [...model.dependencies.sdkNamespaces].map(([name, values]) => [name, [...values]]),
        ),
      },
      sources: Object.fromEntries(model.sources),
    },
  };
}
