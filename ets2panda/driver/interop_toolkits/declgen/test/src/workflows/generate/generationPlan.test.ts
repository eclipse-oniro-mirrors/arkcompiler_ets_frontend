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

import * as fs from 'node:fs';
import * as path from 'node:path';

import {
  prepareConfiguredGenerationPlan,
  prepareGenerationPlan,
} from '../../../../src/workflows/generate/generationPlan';
import { GenerateWorkflow } from '../../../../src/workflows/generate';
import {
  createTestProject,
  writeModule,
  writeNewSdkComponents,
  writeUnifiedSdkComponents,
  writeLegacySide,
  writeJson,
} from '../fixtures/project';

describe('prepareGenerationPlan', () => {
  let tempDir: string;
  let projectRoot: string;
  let sdkDir: string;

  beforeEach(() => {
    ({ tempDir, projectRoot, sdkDir } = createTestProject());
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('previews a configuration root without starting the executor', async () => {
    const execute = jest.fn();
    const plan = await new GenerateWorkflow(execute).run(projectRoot, {}, { entryModule: 'entry' }, true);
    expect(plan.product).toBe('default');
    expect(execute).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(projectRoot, 'build'))).toBe(false);
  });

  it('returns the model, entries, SDK and every distinct non-test project target', async () => {
    const plan = await prepareGenerationPlan({}, projectRoot, [], ['entry']);

    expect(plan.entryFiles).toEqual([]);
    expect(plan.entryModules).toEqual(['entry']);
    expect(plan.projectMetadata.projectRoot).toBe(projectRoot);
    expect(plan.projectMetadata.modules.all.map((module) => module.packageName)).toEqual([
      'com.example.entry',
      'com.example.library',
    ]);
    expect(plan.targets).toEqual(['phone', 'default', 'vip']);
    expect(plan.product).toBe('default');
    expect(plan.sdk.layout.roots.dynamic.ohos).toBe(path.join(sdkDir, '5.0.2', 'ets', 'dynamic'));
  });

  it('selects the flattened ETS and separate ATS components in the new SDK layout', async () => {
    fs.rmSync(path.join(sdkDir, '5.0.2', 'ets', 'static'), { recursive: true });
    fs.rmSync(path.join(sdkDir, '5.0.2', 'ets', 'dynamic'), { recursive: true });
    writeNewSdkComponents(sdkDir, '5.0.2');

    const plan = await prepareGenerationPlan({}, projectRoot, [], ['entry']);
    const ets = path.join(sdkDir, '5.0.2', 'ets');
    const ats = path.join(sdkDir, '5.0.2', 'ats');

    expect(plan.sdk.layout.roots).toEqual({ static: { ohos: ats }, dynamic: { ohos: ets } });
    expect(plan.sdk.layout.apis.static).toEqual(['api', 'kits', 'arkts'].map((prefix) => path.join(ats, prefix)));
    expect(plan.sdk.layout.apis.dynamic).toEqual(['api', 'kits', 'arkts'].map((prefix) => path.join(ets, prefix)));
    expect(plan.sdk.layout.buildTools).toEqual({
      static: path.join(ats, 'build-tools'),
      dynamic: path.join(ets, 'build-tools'),
    });
    expect(plan.sdk.layout.plugins).toEqual({
      static: { 'ArkUI-Interop': path.join(ats, 'build-tools/ui-plugins/lib/interop-plugins/index.js') },
      dynamic: { 'ArkUI-Interop': path.join(ets, 'build-tools/ets-loader/lib/process_interop_ui.js') },
    });
  });

  it('omits plugin scripts that are absent during SDK selection', async () => {
    fs.rmSync(path.join(sdkDir, '5.0.2', 'ets', 'static'), { recursive: true });
    fs.rmSync(path.join(sdkDir, '5.0.2', 'ets', 'dynamic'), { recursive: true });
    writeNewSdkComponents(sdkDir, '5.0.2');
    fs.rmSync(path.join(sdkDir, '5.0.2', 'ats', 'build-tools/ui-plugins/lib/interop-plugins/index.js'), {
      force: true,
    });

    const plan = await prepareGenerationPlan({}, projectRoot, [], ['entry']);

    expect(plan.sdk.layout.plugins.static).toEqual({});
    expect(plan.sdk.layout.plugins.dynamic).toEqual({
      'ArkUI-Interop': path.join(sdkDir, '5.0.2', 'ets', 'build-tools/ets-loader/lib/process_interop_ui.js'),
    });
  });

  it('selects new OHOS roots and legacy HMS roots independently', async () => {
    fs.rmSync(path.join(sdkDir, '5.0.2', 'ets', 'static'), { recursive: true });
    fs.rmSync(path.join(sdkDir, '5.0.2', 'ets', 'dynamic'), { recursive: true });
    writeNewSdkComponents(sdkDir, '5.0.2');
    const hms = path.join(sdkDir, 'default', 'hms', 'ets');
    writeLegacySide(hms);
    writeUnifiedSdkComponents(sdkDir);
    fs.writeFileSync(
      path.join(projectRoot, 'build-profile.json5'),
      JSON.stringify({
        app: {
          products: [{ name: 'default', runtimeOS: 'HarmonyOS', compatibleSdkVersion: '5.0.2', arkTSVersion: '1.2' }],
        },
        modules: [{ name: 'entry', srcPath: './entry' }],
      }),
    );
    process.env.DEVECO_SDK_HOME = sdkDir;

    try {
      const plan = await prepareGenerationPlan({}, projectRoot, [], ['entry']);
      expect(plan.sdk.layout.roots).toEqual({
        static: { ohos: path.join(sdkDir, 'default', 'openharmony', 'ats'), hms: path.join(hms, 'static') },
        dynamic: { ohos: path.join(sdkDir, 'default', 'openharmony', 'ets'), hms: path.join(hms, 'dynamic') },
      });
    } finally {
      delete process.env.DEVECO_SDK_HOME;
    }
  });

  it('keeps an explicitly selected test target', async () => {
    const plan = await prepareGenerationPlan({ target: 'ohosTest' }, projectRoot, [], ['entry']);

    expect(plan.targets).toEqual(['ohosTest']);
  });

  it('keeps the supplied entry and narrows an explicit target to one item', async () => {
    const plan = await prepareGenerationPlan({ target: 'phone' }, projectRoot, [], ['com.example.entry']);

    expect(plan.entryFiles).toEqual([]);
    expect(plan.entryModules).toEqual(['com.example.entry']);
    expect(plan.targets).toEqual(['phone']);
  });

  it('uses direct file entries without selecting an entry module', async () => {
    const input = path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'Index.ets');
    const plan = await prepareGenerationPlan({}, projectRoot, [input, input], []);

    expect(plan.entryFiles).toEqual([input]);
    expect(plan.entryModules).toEqual([]);
    expect(plan.buildOption.stripInteropMapping).toBe(false);
  });

  it('resolves project, root and reachable dependency configs into generation entries', async () => {
    const profilePath = path.join(projectRoot, 'build-profile.json5');
    const profile = JSON.parse(fs.readFileSync(profilePath, 'utf-8')) as {
      modules: { name: string; srcPath: string }[];
    };
    profile.modules.push({ name: 'transitive', srcPath: './transitive' });
    writeJson(profilePath, profile);
    writeModule(projectRoot, 'transitive', 'com.example.transitive', 'default');

    const entrySource = path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'Index.ets');
    const librarySource = path.join(projectRoot, 'library', 'src', 'main', 'ets', 'Library.ats');
    const transitiveSource = path.join(projectRoot, 'transitive', 'src', 'main', 'ets', 'Transitive.ats');
    fs.mkdirSync(path.dirname(entrySource), { recursive: true });
    fs.mkdirSync(path.dirname(librarySource), { recursive: true });
    fs.mkdirSync(path.dirname(transitiveSource), { recursive: true });
    fs.writeFileSync(entrySource, 'let value = 1;', 'utf-8');
    fs.writeFileSync(librarySource, '', 'utf-8');
    fs.writeFileSync(transitiveSource, '', 'utf-8');
    writeJson(path.join(projectRoot, 'entry', 'oh-package.json5'), {
      name: 'com.example.entry',
      dependencies: { 'com.example.library': 'file:./library' },
    });
    writeJson(path.join(projectRoot, 'library', 'oh-package.json5'), {
      name: 'com.example.library',
      dependencies: { 'com.example.transitive': 'file:./transitive' },
    });
    writeJson(path.join(projectRoot, 'interop-config.json5'), {
      interopBuildOption: { stripInteropMapping: true },
    });
    writeJson(path.join(projectRoot, 'entry', 'interop-config.json5'), {
      interopEntries: { dynamic: ['src/main/ets/Index.ets'], dependency: { package: ['com.example.library'] } },
    });
    writeJson(path.join(projectRoot, 'library', 'interop-config.json5'), {
      interopEntries: { static: ['src/main/ets/Library.ats'] },
    });
    writeJson(path.join(projectRoot, 'transitive', 'interop-config.json5'), {
      interopEntries: { static: ['src/main/ets/Transitive.ats'] },
    });

    const plan = await prepareConfiguredGenerationPlan({}, projectRoot, 'entry');

    expect(plan.entryModules).toEqual(['com.example.library']);
    expect(plan.entryFiles).toEqual([entrySource, transitiveSource]);
    expect(plan.buildOption.stripInteropMapping).toBe(true);
  });

  it('does not read configs outside the configuration root dependency scope', async () => {
    fs.writeFileSync(path.join(projectRoot, 'library', 'interop-config.json5'), '{ invalid', 'utf-8');

    const plan = await prepareConfiguredGenerationPlan({}, projectRoot, 'entry');

    expect(plan.entryModules).toEqual([]);
    expect(plan.entryFiles).toEqual([]);
  });
});
