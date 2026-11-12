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

import { readFileSync } from 'node:fs';

import type * as common from '@interop-toolkits/common';

import type { GenerationPlan } from '../../shared/generationPlan';
import type * as cacheManagement from '../cache-management';
import type * as compilerConfig from '../compiler-config';
import type { DependencyWorkerInput, DependencyWorkerRequest } from './dependencyWorkerTask';
import type * as entryResolution from '../entry-resolution';
import { availableWorkerCount, isParallelForced, isSerialForced } from '../../infrastructure/worker/workerPool';
import type { Executor } from '../../infrastructure/session/generationSession';

export { createSourceIndex } from './targetFileManager';
export type AnalysisInput = Pick<GenerationPlan, 'projectMetadata' | 'sdk'>;

export interface TargetDependencyTask {
  readonly targetName: string;
  readonly targetLayout: cacheManagement.TargetCacheLayout;
  readonly entries: entryResolution.TargetEntries;
  readonly configs: compilerConfig.CompilerConfigPaths;
}

const PARALLEL_INPUT_THRESHOLD = 64;
const SDK_DEPENDENCY = /^@(ohos|hms|kit|system|arkts)(?:[./]|$)/i;

/** Resolves every target serially for small inputs, or with bounded workers for large inputs. */
export async function resolveDependencyClosures(
  { projectMetadata, sdk }: AnalysisInput,
  tasks: readonly TargetDependencyTask[],
  workers: { dependency(): Executor },
): Promise<ReadonlyMap<string, readonly string[]>> {
  const workerInputs = createWorkerInputs(tasks);
  if (workerInputs.length === 0) {
    return new Map(tasks.map((task) => [task.targetName, []]));
  }
  const pool = workers.dependency();
  const results = new Map<string, readonly string[]>();
  let nextTask = 0;
  const runNext = async (): Promise<void> => {
    while (nextTask < workerInputs.length) {
      const input = workerInputs[nextTask++];
      const task = tasks.find((candidate) => candidate.targetName === input.targetName);
      if (task === undefined) {
        throw new Error(`Missing dependency task for target '${input.targetName}'`);
      }
      const request: DependencyWorkerRequest = {
        plan: { projectMetadata, sdk },
        targetLayout: task.targetLayout,
        input,
      };
      const files = await pool.run<DependencyWorkerRequest, readonly string[]>(request);
      results.set(task.targetName, [...new Set([...(results.get(task.targetName) ?? []), ...files])]);
    }
  };
  await Promise.all(
    Array.from({ length: shouldParallelize(tasks) ? availableWorkerCount(workerInputs.length) : 1 }, runNext),
  );
  return new Map(tasks.map((task) => [task.targetName, [...(results.get(task.targetName) ?? [])].sort()]));
}

/** Small workload decision helper; actual resolution always runs in a worker. */
export function shouldParallelize(tasks: readonly TargetDependencyTask[]): boolean {
  if (isSerialForced()) {
    return false;
  }
  if (isParallelForced()) {
    return true;
  }
  const taskCount = tasks.reduce(
    (count, task) => count + Number(task.entries.staticFiles.length > 0) + Number(task.entries.dynamicFiles.length > 0),
    0,
  );
  if (taskCount < 2 || availableWorkerCount(taskCount) < 2) {
    return false;
  }
  const inputCount = tasks.reduce(
    (count, task) => count + task.entries.staticFiles.length + task.entries.dynamicFiles.length,
    0,
  );
  if (inputCount >= PARALLEL_INPUT_THRESHOLD) {
    return true;
  }
  return projectDependencyCount(tasks) >= PARALLEL_INPUT_THRESHOLD;
}

function createWorkerInputs(tasks: readonly TargetDependencyTask[]): DependencyWorkerInput[] {
  return tasks.flatMap((task) => [
    ...(task.entries.staticFiles.length > 0
      ? [
          {
            kind: 'static' as const,
            targetName: task.targetName,
            entries: task.entries.staticFiles,
            configs: task.configs,
          },
        ]
      : []),
    ...(task.entries.dynamicFiles.length > 0
      ? [
          {
            kind: 'dynamic' as const,
            targetName: task.targetName,
            entries: task.entries.dynamicFiles,
            configs: task.configs,
          },
        ]
      : []),
  ]);
}

function projectDependencyCount(tasks: readonly TargetDependencyTask[]): number {
  let count = 0;
  const seen = new Set<string>();
  for (const task of tasks) {
    if (seen.has(task.configs.arktsconfigPath)) {
      continue;
    }
    seen.add(task.configs.arktsconfigPath);
    const config = JSON.parse(readFileSync(task.configs.arktsconfigPath, 'utf8')) as common.arktsconfig.ArkTSConfig;
    count += Object.keys(config.compilerOptions.dependencies).filter((key) => !SDK_DEPENDENCY.test(key)).length;
  }
  return count;
}
