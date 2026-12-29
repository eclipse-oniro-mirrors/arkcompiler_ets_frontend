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
import * as dependencyAnalysis from '../../../../src/abilities/dependency-analysis';
import * as cacheManagement from '../../../../src/abilities/cache-management';

import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

describe('resolveTargetDependencyClosure', () => {
  const run = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.DECLGEN_DEP_CLOSURE_FORCE_SERIAL;
    delete process.env.DECLGEN_FORCE_PARALLEL;
  });

  it('resolves dynamic and static entries through workers and merges their files', async () => {
    run
      .mockResolvedValueOnce(['/project/static.ats', '/project/shared.ets'])
      .mockResolvedValueOnce(['/project/dynamic.ets', '/project/shared.ets']);
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dependency-worker-'));
    const arktsconfigPath = path.join(tempDir, 'arktsconfig.json');
    await fs.writeFile(arktsconfigPath, JSON.stringify({ compilerOptions: { dependencies: {} } }), 'utf8');
    const plan = {
      entryFiles: ['/project/unrelated.ets'],
      projectMetadata: { projectRoot: '/project', modules: { all: [] }, sources: new Map() },
      sdk: {
        layout: {
          apis: { dynamic: [], static: [] },
          interopApis: { dynamic: [], static: [] },
          buildTools: { static: '/sdk/static/build-tools' },
        },
      },
    } as unknown as GenerationPlan;

    const result = await dependencyAnalysis.resolveDependencyClosures(
      plan,
      [
        {
          targetName: 'default',
          targetLayout: cacheManagement.createCacheLayout('/cache').target('default'),
          entries: { dynamicFiles: ['/project/dynamic.ets'], staticFiles: ['/project/static.ats'] },
          configs: { tsconfigPath: '/cache/tsconfig.json', arktsconfigPath },
        },
      ],
      { dependency: () => ({ run }) },
    );

    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[0][0].plan).toEqual({ projectMetadata: plan.projectMetadata, sdk: plan.sdk });
    expect(result.get('default')).toEqual(
      ['/project/dynamic.ets', '/project/shared.ets', '/project/static.ats'].sort(),
    );
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('uses workers only for multiple tasks with large project inputs', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dependency-schedule-'));
    try {
      const configPath = path.join(tempDir, 'arktsconfig.json');
      await fs.writeFile(configPath, JSON.stringify({ compilerOptions: { dependencies: {} } }), 'utf8');
      const tasks = ['default', 'vip'].map((targetName) => ({
        targetName,
        targetLayout: cacheManagement.createCacheLayout('/cache').target(targetName),
        entries: { staticFiles: [], dynamicFiles: [`/project/${targetName}.ets`] },
        configs: { tsconfigPath: '/cache/tsconfig.json', arktsconfigPath: configPath },
      }));

      expect(dependencyAnalysis.shouldParallelize(tasks)).toBe(false);
      tasks[0].entries = {
        staticFiles: [],
        dynamicFiles: Array.from({ length: 64 }, (_, index) => `/project/${index}.ets`),
      };
      expect(dependencyAnalysis.shouldParallelize(tasks)).toBe(true);
      process.env.DECLGEN_FORCE_PARALLEL = 'true';
      expect(dependencyAnalysis.shouldParallelize(tasks)).toBe(true);
      process.env.DECLGEN_DEP_CLOSURE_FORCE_SERIAL = '1';
      expect(dependencyAnalysis.shouldParallelize(tasks)).toBe(false);
      process.env.DECLGEN_DEP_CLOSURE_FORCE_SERIAL = 'true';
      expect(dependencyAnalysis.shouldParallelize(tasks)).toBe(false);
    } finally {
      delete process.env.DECLGEN_DEP_CLOSURE_FORCE_SERIAL;
      delete process.env.DECLGEN_FORCE_PARALLEL;
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('does not parallelize solely because arktsconfig contains many SDK dependencies', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dependency-sdk-schedule-'));
    try {
      const configPath = path.join(tempDir, 'arktsconfig.json');
      const dependencies = Object.fromEntries(
        Array.from({ length: 100 }, (_, index) => [`@ohos.example${index}`, { path: `/sdk/${index}.d.ets` }]),
      );
      await fs.writeFile(configPath, JSON.stringify({ compilerOptions: { dependencies } }), 'utf8');
      const tasks = ['default', 'vip'].map((targetName) => ({
        targetName,
        targetLayout: cacheManagement.createCacheLayout('/cache').target(targetName),
        entries: { staticFiles: [], dynamicFiles: [`/project/${targetName}.ets`] },
        configs: { tsconfigPath: '/cache/tsconfig.json', arktsconfigPath: configPath },
      }));

      expect(dependencyAnalysis.shouldParallelize(tasks)).toBe(false);
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});
