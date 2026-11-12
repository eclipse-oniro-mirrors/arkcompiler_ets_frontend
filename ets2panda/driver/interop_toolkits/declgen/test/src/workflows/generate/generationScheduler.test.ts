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

import type { GenerationPlan } from '../../../../src/shared/generationPlan';
import {
  generateDeclarations,
  shouldParallelizeGeneration,
} from '../../../../src/workflows/generate/generationScheduler';
import * as cacheManagement from '../../../../src/abilities/cache-management';

function artifact(name: string) {
  return { sourcePath: `/project/${name}.ets`, outputPath: `/out/${name}.d.ats`, language: 'dynamic' as const };
}

describe('generation scheduling', () => {
  const run = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.DECLGEN_FORCE_PARALLEL;
    delete process.env.DECLGEN_FORCE_SERIAL;
  });

  it('runs even one target through a worker', async () => {
    const tasks = [
      {
        targetLayout: cacheManagement.createCacheLayout('/cache').target('default'),
        artifacts: [artifact('a')],
      },
    ];
    const result = { target: 'default', artifacts: [{ outputPath: '/out/a.d.ats', status: 'unknown' }] };
    run.mockResolvedValue(result);
    expect(shouldParallelizeGeneration(tasks)).toBe(false);

    const plan = { sdk: { layout: {} }, projectMetadata: {} } as GenerationPlan;
    await expect(generateDeclarations(plan, tasks, { generation: () => ({ run }) })).resolves.toEqual([result]);

    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({
      projectMetadata: {},
      sdk: {},
      targetLayout: tasks[0].targetLayout,
      artifacts: tasks[0].artifacts,
    });
  });

  it('supports forcing parallel generation for debugging', () => {
    const tasks = ['default', 'vip'].map((targetName) => ({
      targetLayout: cacheManagement.createCacheLayout('/cache').target(targetName),
      artifacts: [artifact('a')],
    }));
    expect(shouldParallelizeGeneration(tasks)).toBe(false);
    process.env.DECLGEN_FORCE_PARALLEL = '1';
    expect(shouldParallelizeGeneration(tasks)).toBe(true);
    process.env.DECLGEN_FORCE_SERIAL = 'true';
    expect(shouldParallelizeGeneration(tasks)).toBe(false);
  });

  it('parallelizes only large multi-target inputs', () => {
    const small = ['default', 'vip'].map((targetName) => ({
      targetLayout: cacheManagement.createCacheLayout('/cache').target(targetName),
      artifacts: [artifact('a')],
    }));
    expect(shouldParallelizeGeneration(small)).toBe(false);
    const large = small.map((task) => ({
      ...task,
      artifacts: Array.from({ length: 32 }, (_, index) => artifact(String(index))),
    }));
    expect(shouldParallelizeGeneration(large)).toBe(true);
  });
});
