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

import { promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import * as os from 'node:os';
import * as path from 'node:path';

import type { GenerationPlan } from '../../../../src/shared/generationPlan';
import { DeclgenRunner } from '../../../../src/workflows/generate/runner';
import * as declarationPlanning from '../../../../src/abilities/declaration-planning';
import * as declarationGeneration from '../../../../src/abilities/declaration-generation';
import * as cacheManagement from '../../../../src/abilities/cache-management';
import * as compilerConfig from '../../../../src/abilities/compiler-config';
import * as dependencyAnalysis from '../../../../src/abilities/dependency-analysis';
import { GenerationSession } from '../../../../src/infrastructure/session/generationSession';
import type * as projectAbility from '../../../../src/abilities/project';
import type { SdkLayout } from '../../../../src/abilities/project/sdk/types';

interface TestCompilerConfig {
  readonly compilerOptions: {
    readonly cacheDir?: string;
    readonly target?: number;
    readonly module?: number;
    readonly noEmit?: boolean;
    readonly etsLoaderPath?: string;
    readonly baseUrl?: string;
    readonly paths?: Record<string, string[]>;
  };
}

describe('DeclgenRunner target compiler configuration preparation', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'declgen-target-configs-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('does not write configs or artifacts during planning, and generation uses the planned paths', async () => {
    const projectRoot = path.join(tempDir, 'project');
    const moduleRoot = path.join(projectRoot, 'entry');
    await fs.mkdir(path.join(moduleRoot, 'src', 'main', 'ets'), { recursive: true });
    await fs.mkdir(path.join(moduleRoot, 'src', 'vip', 'ets'), { recursive: true });
    const defaultSource = path.join(moduleRoot, 'src', 'main', 'ets', 'Default.ets');
    const vipSource = path.join(moduleRoot, 'src', 'vip', 'ets', 'Vip.ets');
    await fs.writeFile(defaultSource, 'export const value = 1;\n', 'utf8');
    await fs.writeFile(vipSource, 'export const value = 2;\n', 'utf8');

    const sdk = createSdkLayout(tempDir);
    const defaultTsconfigPath = await writeDefaultTsconfig(sdk);

    const plan = createPlan(projectRoot, moduleRoot, sdk, defaultSource, vipSource);

    const cache = path.join(tempDir, 'cache');
    const layout = cacheManagement.createCacheLayout(cache, plan.product);
    const config = await compilerConfig.buildTargetCompilerConfigs(plan, layout.target('default'));
    const closures = new Map([
      ['default', [defaultSource]],
      ['vip', [vipSource]],
    ]);
    const declarations = declarationPlanning.createDeclarationPlan(
      plan,
      closures,
      dependencyAnalysis.createSourceIndex(plan.projectMetadata),
      'partial',
    );
    await expect(fs.stat(cache)).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.stat(path.join(projectRoot, 'interop-gen'))).rejects.toMatchObject({ code: 'ENOENT' });

    const runner = new DeclgenRunner(plan, cache);
    await runner.run();
    expect(await readConfig(config.paths.arktsconfigPath)).toEqual(config.arktsconfig);
    expect(await readConfig(config.paths.tsconfigPath)).toEqual(config.tsconfig);

    const defaultCache = path.join(tempDir, 'cache', 'release', 'default');
    const vipCache = path.join(tempDir, 'cache', 'release', 'vip');
    const defaultArktsconfig = await readConfig(path.join(defaultCache, 'arktsconfig.json'));
    const vipArktsconfig = await readConfig(path.join(vipCache, 'arktsconfig.json'));
    expect(defaultArktsconfig.compilerOptions.cacheDir).toBe(defaultCache);
    expect(vipArktsconfig.compilerOptions.cacheDir).toBe(vipCache);
    expect(JSON.stringify(defaultArktsconfig)).toContain(defaultSource);
    expect(JSON.stringify(defaultArktsconfig)).not.toContain(vipSource);
    expect(JSON.stringify(vipArktsconfig)).toContain(vipSource);
    expect(JSON.stringify(vipArktsconfig)).not.toContain(defaultSource);

    const tsconfig = await readConfig(path.join(vipCache, 'tsconfig.json'));
    expect(tsconfig.compilerOptions.target).toBe(8);
    expect(tsconfig.compilerOptions.module).toBe(1);
    expect(tsconfig.compilerOptions.noEmit).toBe(true);
    expect(tsconfig.compilerOptions.etsLoaderPath).toBe(path.dirname(defaultTsconfigPath));
    expect(tsconfig.compilerOptions.baseUrl).toBe(projectRoot);
    expect(tsconfig.compilerOptions.paths).toEqual({
      '*': ['*'],
      'entry/*': ['entry/src/vip/*', 'entry/src/main/*'],
    });
    const defaultTsconfig = await readConfig(path.join(defaultCache, 'tsconfig.json'));
    expect(defaultTsconfig.compilerOptions.paths?.['entry/*']).toEqual(['entry/src/main/*']);
    const declarationPath = path.join(projectRoot, 'interop-gen', 'entry', 'src', 'main', 'ets', 'Default.d.ats');
    await expect(fs.readFile(declarationPath, 'utf8')).resolves.toContain('value');
    const outputs = declarations.targets.flatMap((target) => target.artifacts.map((artifact) => artifact.outputPath));
    expect(outputs).toEqual([
      declarationPath,
      path.join(projectRoot, 'interop-gen', 'entry', 'src', 'vip', 'ets', 'Vip.d.ats'),
    ]);
    const times = () => Promise.all(outputs.map(async (file) => (await fs.stat(file)).mtimeMs));
    const before = await times();
    await runner.run();
    expect(await times()).toEqual(before);
  }, 20000);

  it('reports dynamic writes, reuse and repairs using the real engine', async () => {
    const sourcePath = path.join(tempDir, 'entry', 'Main.ets');
    const outputPath = path.join(tempDir, 'out', 'Main.d.ats');
    await fs.mkdir(path.dirname(sourcePath));
    await fs.writeFile(sourcePath, 'export const value: number = 1;');
    const sdk = createSdkLayout(tempDir);
    const plan = createPlan(tempDir, path.dirname(sourcePath), sdk, sourcePath, sourcePath);
    const targetLayout = cacheManagement.createCacheLayout(path.join(tempDir, 'cache')).target('default');
    await fs.mkdir(targetLayout.root, { recursive: true });
    await fs.writeFile(path.join(targetLayout.root, 'tsconfig.json'), '{}');
    const generate = () =>
      declarationGeneration.generateTargetDeclarations({
        projectMetadata: plan.projectMetadata,
        sdk,
        targetLayout,
        artifacts: [{ sourcePath, outputPath, language: 'dynamic' }],
      });
    const first = await generate();
    const content = await fs.readFile(outputPath);
    const hash = createHash('sha256').update(content).digest('hex');
    expect(first.artifacts).toEqual([{ outputPath, status: 'written', hash }]);
    expect((await generate()).artifacts).toEqual([{ outputPath, status: 'reused' }]);
    await fs.writeFile(outputPath, 'modified');
    expect(await generate()).toEqual(first);
    expect(await fs.readFile(outputPath)).toEqual(content);
    await fs.unlink(outputPath);
    expect(await generate()).toEqual(first);
    await fs.unlink(outputPath);
    await fs.mkdir(outputPath);
    await expect(generate()).rejects.toMatchObject({ code: 'EISDIR' });
  }, 20000);

  it('isolates concurrent runs and releases a failed run before retrying', async () => {
    const sdk = createSdkLayout(tempDir);
    await writeDefaultTsconfig(sdk);
    const makeRun = async (name: string) => {
      const root = path.join(tempDir, name);
      const moduleRoot = path.join(root, 'entry');
      const file = path.join(moduleRoot, 'src/main/Main.ets');
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, 'export const value = 1;\n');
      const plan = createPlan(root, moduleRoot, sdk, file, path.join(moduleRoot, 'src/vip/Vip.ets'), ['default']);
      const session = new GenerationSession();
      const cache = path.join(root, 'cache');
      const run = () => new DeclgenRunner(plan, cache, () => session).run();
      return { plan, session, cache, run };
    };
    const a = await makeRun('a');
    const b = await makeRun('b');
    jest.spyOn(a.session.dependency(), 'run').mockRejectedValueOnce(new Error('dependency failure'));
    const results = await Promise.allSettled([a.run(), b.run()]);
    expect(results[0]).toMatchObject({ status: 'rejected', reason: new Error('dependency failure') });
    expect(results[1].status).toBe('fulfilled');
    expect(() => a.session.dependency()).toThrow('closed');
    expect(() => b.session.generation()).toThrow('closed');
    expect(a.session.diagnostics).not.toBe(b.session.diagnostics);
    await new DeclgenRunner(a.plan, a.cache).run();
    await expect(
      fs.readFile(path.join(a.plan.projectMetadata.projectRoot, 'interop-gen/entry/src/main/Main.d.ats'), 'utf8'),
    ).resolves.toContain('value');
  }, 30000);

  it('rejects a competing snapshot before it can overwrite the running plan', async () => {
    const plan = createPlan(tempDir, tempDir, createSdkLayout(tempDir), 'default.ets', 'vip.ets');
    const cache = path.join(tempDir, 'cache');
    await cacheManagement.withCacheWriteLock(cache, async () => {
      await cacheManagement.writeGenerationSnapshot(plan, cacheManagement.createCacheLayout(cache, plan.product));
      const createSession = jest.fn(() => new GenerationSession());
      await expect(new DeclgenRunner({ ...plan, targets: ['vip'] }, cache, createSession).run()).rejects.toThrow(
        'cache is locked',
      );
      expect(createSession).not.toHaveBeenCalled();
      const snapshot = JSON.parse(await fs.readFile(path.join(cache, 'release/generation-plan.json'), 'utf8'));
      expect(snapshot.targets).toEqual(['default', 'vip']);
    });
  });

  it('releases the lock without starting workers when the snapshot cannot be published', async () => {
    const plan = createPlan(tempDir, tempDir, createSdkLayout(tempDir), 'default.ets', 'vip.ets');
    const cache = path.join(tempDir, 'cache');
    const layout = cacheManagement.createCacheLayout(cache, plan.product);
    await fs.mkdir(path.join(layout.root, 'generation-plan.json'), { recursive: true });
    const createSession = jest.fn(() => new GenerationSession());
    await expect(new DeclgenRunner(plan, cache, createSession).run()).rejects.toMatchObject({
      syscall: 'rename',
      dest: path.join(layout.root, 'generation-plan.json'),
    });
    expect(createSession).not.toHaveBeenCalled();
    expect(await fs.readdir(layout.root)).toEqual(['generation-plan.json']);
    await expect(fs.stat(`${cache}.lock`)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('uses only OpenHarmony and HMOS static api declarations and ignores a missing HMOS api', async () => {
    const projectRoot = path.join(tempDir, 'project');
    const moduleRoot = path.join(projectRoot, 'entry');
    const defaultSource = path.join(moduleRoot, 'src', 'main', 'ets', 'Default.ets');
    const vipSource = path.join(moduleRoot, 'src', 'vip', 'ets', 'Vip.ets');
    await fs.mkdir(path.dirname(defaultSource), { recursive: true });
    await fs.mkdir(path.dirname(vipSource), { recursive: true });
    await fs.writeFile(defaultSource, 'export const value = 1;\n', 'utf8');
    await fs.writeFile(vipSource, 'export const value = 2;\n', 'utf8');

    const sdk = createSdkLayout(tempDir);
    await writeDefaultTsconfig(sdk);
    const openHarmonyEts = path.join(tempDir, 'sdk', 'ets');
    const hmosEts = path.join(tempDir, 'hmos', 'ets');
    sdk.roots.static.hms = path.join(hmosEts, 'static');
    const openHarmonyApi = path.join(openHarmonyEts, 'static', 'api');
    const hmosApi = path.join(hmosEts, 'static', 'api');
    const excludedDeclarations = [
      { root: path.join(openHarmonyEts, 'static', 'kits'), name: '@ohos.staticKits' },
      { root: path.join(openHarmonyEts, 'static', 'arkts'), name: '@ohos.staticArkts' },
      { root: path.join(openHarmonyEts, 'static', 'build-tools'), name: '@ohos.buildTools' },
      { root: path.join(openHarmonyEts, 'dynamic', 'api'), name: '@ohos.dynamic' },
      { root: path.join(hmosEts, 'static', 'kits'), name: '@hms.staticKits' },
      { root: path.join(hmosEts, 'dynamic', 'api'), name: '@hms.dynamic' },
    ];
    sdk.apis = {
      static: [
        openHarmonyApi,
        path.join(openHarmonyEts, 'static', 'kits'),
        path.join(openHarmonyEts, 'static', 'arkts'),
        path.join(openHarmonyEts, 'static', 'build-tools'),
      ],
      dynamic: [path.join(openHarmonyEts, 'dynamic', 'api')],
    };
    await writeDeclaration(path.join(openHarmonyApi, '@ohos.included.d.ets'));
    await writeDeclaration(path.join(hmosApi, '@hms.included.d.ets'));
    for (const declaration of excludedDeclarations) {
      await writeDeclaration(path.join(declaration.root, `${declaration.name}.d.ets`));
    }

    const plan = createPlan(projectRoot, moduleRoot, sdk, defaultSource, vipSource, ['default']);
    const cachePath = path.join(tempDir, 'cache');
    await new DeclgenRunner(plan, cachePath).run();

    const config = await readConfig(path.join(cachePath, 'release', 'default', 'arktsconfig.json'));
    expect(config.compilerOptions.paths?.['@ohos.included']).toEqual([path.join(openHarmonyApi, '@ohos.included')]);
    expect(config.compilerOptions.paths?.['@hms.included']).toEqual([path.join(hmosApi, '@hms.included')]);
    for (const declaration of excludedDeclarations) {
      expect(config.compilerOptions.paths?.[declaration.name]).toBeUndefined();
    }

    await fs.rm(hmosApi, { recursive: true, force: true });
    const missingHmosCachePath = path.join(tempDir, 'missing-hmos-cache');
    await expect(new DeclgenRunner(plan, missingHmosCachePath).run()).resolves.toBeUndefined();
    const missingHmosConfig = await readConfig(
      path.join(missingHmosCachePath, 'release', 'default', 'arktsconfig.json'),
    );
    expect(missingHmosConfig.compilerOptions.paths?.['@ohos.included']).toEqual([
      path.join(openHarmonyApi, '@ohos.included'),
    ]);
    expect(missingHmosConfig.compilerOptions.paths?.['@hms.included']).toBeUndefined();
  });
});

async function writeDefaultTsconfig(sdk: SdkLayout): Promise<string> {
  const defaultTsconfigPath = path.join(sdk.buildTools.dynamic, 'ets-loader', 'tsconfig.json');
  await fs.mkdir(path.dirname(defaultTsconfigPath), { recursive: true });
  await fs.writeFile(defaultTsconfigPath, '{ /* SDK defaults */ "compilerOptions": { "target": "es2015" } }', 'utf8');
  return defaultTsconfigPath;
}

function createPlan(
  projectRoot: string,
  moduleRoot: string,
  sdk: SdkLayout,
  defaultSource: string,
  vipSource: string,
  targets: string[] = ['default', 'vip'],
): GenerationPlan {
  return {
    entryFiles: [],
    entryModules: ['entry'],
    buildOption: { stripInteropMapping: false },
    product: 'release',
    sdk: { product: 'release', layout: sdk },
    projectMetadata: createProjectMetadata(projectRoot, moduleRoot, defaultSource, vipSource),
    targets,
  } as GenerationPlan;
}

async function writeDeclaration(filePath: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, 'export declare const value: string;\n', 'utf8');
}

function createSdkLayout(root: string): SdkLayout {
  return {
    roots: {
      static: { ohos: path.join(root, 'sdk', 'ets', 'static') },
      dynamic: { ohos: path.join(root, 'sdk', 'ets', 'dynamic') },
    },
    apis: { static: [], dynamic: [] },
    interopApis: { static: [], dynamic: [] },
    plugins: { static: {}, dynamic: {} },
    buildTools: {
      static: path.join(root, 'sdk', 'ets', 'static', 'build-tools'),
      dynamic: path.join(root, 'sdk', 'ets', 'dynamic', 'build-tools'),
    },
  };
}

function createProjectMetadata(
  projectRoot: string,
  moduleRoot: string,
  defaultSource: string,
  vipSource: string,
): projectAbility.ProjectMetadata {
  const module = {
    name: 'entry',
    packageName: 'entry',
    origin: 'project' as const,
    type: 'entry',
    language: '1.1' as projectAbility.ProjectMetadata['modules']['all'][number]['language'],
    rootDir: moduleRoot,
    entryFile: undefined,
    version: '1.0.0',
    targets: [
      { name: 'default', sourceRoots: ['src/main'], isTest: false },
      { name: 'vip', sourceRoots: ['src/vip', 'src/main'], isTest: false },
    ],
  };
  return {
    projectRoot,
    app: { app: { bundleName: 'com.example.app' } },
    buildProfile: {},
    modules: { all: [module], byPackageName: new Map([[module.packageName, module]]) },
    dependencies: { edges: [], sdkNamespaces: new Map() },
    sources: new Map([
      [
        module.packageName,
        [
          { path: defaultSource, language: module.language, targets: ['default'], isEntry: false },
          { path: vipSource, language: module.language, targets: ['vip'], isEntry: false },
        ],
      ],
    ]),
  };
}

async function readConfig(filePath: string): Promise<TestCompilerConfig> {
  return JSON.parse(await fs.readFile(filePath, 'utf8')) as TestCompilerConfig;
}
