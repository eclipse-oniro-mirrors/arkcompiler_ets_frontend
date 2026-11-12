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

import {
  prepareConfiguredGenerationPlan,
  prepareGenerationPlan,
  type GenerationPlan,
  type GenerationPlanOptions,
} from './generationPlan';

export type { GenerationPlanOptions } from './generationPlan';

type GenerationInput = { readonly entryModule: string } | { readonly files: readonly string[] };

export class GenerateWorkflow {
  constructor(private readonly execute: (plan: GenerationPlan) => Promise<void>) {}

  async run(
    projectRoot: string,
    options: GenerationPlanOptions,
    input: GenerationInput,
    dryRun: boolean,
  ): Promise<GenerationPlan> {
    const plan =
      'files' in input
        ? await prepareGenerationPlan(options, projectRoot, input.files, [])
        : await prepareConfiguredGenerationPlan(options, projectRoot, input.entryModule);
    if (!dryRun) {
      await this.execute(plan);
    }
    return plan;
  }
}
