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

import type { GenerationPlan } from '../../shared/generationPlan';
import { availableWorkerCount, isParallelForced, isSerialForced } from '../../infrastructure/worker/workerPool';
import type { GenerationSession } from '../../infrastructure/session/generationSession';
import type * as cacheManagement from '../../abilities/cache-management';
import type * as declarationPlanning from '../../abilities/declaration-planning';
import type * as declarationGeneration from '../../abilities/declaration-generation';

export interface TargetGenerationTask {
  readonly targetLayout: cacheManagement.TargetCacheLayout;
  readonly artifacts: readonly declarationPlanning.PlannedArtifact[];
}

const PARALLEL_GENERATION_INPUT_THRESHOLD = 64;

/** Runs all generation in workers, keeping static before dynamic inside each target. */
export async function generateDeclarations(
  plan: GenerationPlan,
  tasks: readonly TargetGenerationTask[],
  workers: Pick<GenerationSession, 'generation'>,
): Promise<declarationGeneration.TargetGenerationResult[]> {
  const inputs = tasks.filter((task) => task.artifacts.length > 0);
  if (inputs.length === 0) {
    return [];
  }
  const pool = workers.generation();
  const results: declarationGeneration.TargetGenerationResult[] = [];
  let nextTask = 0;
  const runNext = async (): Promise<void> => {
    while (nextTask < inputs.length) {
      const index = nextTask++;
      const task = inputs[index];
      const request: declarationGeneration.TargetGenerationRequest = {
        projectMetadata: plan.projectMetadata,
        sdk: plan.sdk.layout,
        targetLayout: task.targetLayout,
        artifacts: task.artifacts,
      };
      results[index] = await pool.run<
        declarationGeneration.TargetGenerationRequest,
        declarationGeneration.TargetGenerationResult
      >(request);
    }
  };
  await Promise.all(
    Array.from({ length: shouldParallelizeGeneration(inputs) ? availableWorkerCount(inputs.length) : 1 }, runNext),
  );
  return results;
}

export function shouldParallelizeGeneration(tasks: readonly TargetGenerationTask[]): boolean {
  if (isSerialForced()) {
    return false;
  }
  if (isParallelForced()) {
    return tasks.length > 1;
  }
  if (tasks.length < 2) {
    return false;
  }
  const inputCount = tasks.reduce((count, task) => count + task.artifacts.length, 0);
  return inputCount >= PARALLEL_GENERATION_INPUT_THRESHOLD && availableWorkerCount(tasks.length) > 1;
}
