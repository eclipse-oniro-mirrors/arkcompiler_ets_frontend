/*
 * Copyright (c) 2026 Huawei Device Co., Ltd.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import * as common from '@interop-toolkits/common';

import { ModelFindingsError } from '../../../../../src/abilities/project/discovery/errors';
import { loadProjectMetadata } from '../../../../../src/abilities/project/discovery/loadProjectMetadata';
import type { ProjectMetadata, SourceFile } from '../../../../../src/abilities/project/model/projectMetadata';

const LANGUAGE = common.fileUtils.Language;

describe('loadProjectMetadata', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'declgen-model-test-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function write(filePath: string, content = ''): void {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content, 'utf-8');
  }

  function writeJson(filePath: string, value: unknown): void {
    write(filePath, `${JSON.stringify(value, null, 2)}\n`);
  }

  /** Builds a valid synthetic project: two in-project modules, two installed packages, mixed sources. */
  function writeProject(): void {
    writeJson(path.join(tempDir, 'AppScope', 'app.json5'), { app: { bundleName: 'com.example.app' } });
    writeJson(path.join(tempDir, 'build-profile.json5'), {
      app: { products: [{ name: 'default', compatibleSdkVersion: '5.0.2(14)', runtimeOS: 'HarmonyOS' }] },
      modules: [
        { name: 'entry', srcPath: 'entry' },
        { name: 'har1', srcPath: 'har1' },
      ],
    });

    // The entry module: three targets, mixed .ets/.ats sources, test sources, named files, an entry.
    writeJson(path.join(tempDir, 'entry', 'build-profile.json5'), {
      targets: [{ name: 'default' }, { name: 'ohosTest' }, { name: 'vip', source: { sourceRoots: ['src/vip'] } }],
    });
    writeJson(path.join(tempDir, 'entry', 'oh-package.json5'), {
      name: '@app/entry',
      version: '1.0.0',
      main: 'Index.ets',
      dependencies: { libfoo: '1.0.0', '@ohos.worker': '1.0.0', '@app/har1': 'file:../har1' },
      dynamicDependencies: { libdyn: '1.0.0' },
    });
    write(path.join(tempDir, 'entry', 'Index.ets'));
    write(path.join(tempDir, 'entry', 'BuildProfile.ets'));
    writeJson(path.join(tempDir, 'entry', 'src', 'main', 'module.json5'), {
      module: { name: 'entry', type: 'entry' },
    });
    write(path.join(tempDir, 'entry', 'src', 'main', 'ets', 'a.ets'));
    write(path.join(tempDir, 'entry', 'src', 'main', 'ets', 'b.ats'));
    write(path.join(tempDir, 'entry', 'src', 'vip', 'v.ets'));
    write(path.join(tempDir, 'entry', 'src', 'ohosTest', 't.ets'));

    // The har module.
    writeJson(path.join(tempDir, 'har1', 'build-profile.json5'), { targets: [{ name: 'default' }] });
    writeJson(path.join(tempDir, 'har1', 'oh-package.json5'), {
      name: '@app/har1',
      version: '2.0.0',
      main: 'Index.ets',
    });
    write(path.join(tempDir, 'har1', 'Index.ets'));
    writeJson(path.join(tempDir, 'har1', 'src', 'main', 'module.json5'), {
      module: { name: 'har1', type: 'har' },
    });
    write(path.join(tempDir, 'har1', 'src', 'main', 'ets', 'h.ets'));

    // The installed packages: libfoo (linked into the entry module), libdyn (bare).
    const libfooDir = path.join(tempDir, 'oh_modules', 'libfoo');
    writeJson(path.join(libfooDir, 'oh-package.json5'), {
      name: 'libfoo',
      version: '1.0.0',
      main: 'Index.ets',
    });
    write(path.join(libfooDir, 'Index.ets'));
    writeJson(path.join(libfooDir, 'src', 'main', 'module.json5'), { module: { type: 'har' } });
    write(path.join(libfooDir, 'src', 'main', 'ets', 'f.ets'));
    fs.mkdirSync(path.join(tempDir, 'entry', 'oh_modules'), { recursive: true });
    fs.symlinkSync(libfooDir, path.join(tempDir, 'entry', 'oh_modules', 'libfoo'));

    writeJson(path.join(tempDir, 'oh_modules', 'libdyn', 'oh-package.json5'), {
      name: 'libdyn',
      version: '3.0.0',
    });
  }

  /** Isolates a har1 problem from the entry module's dependency on it. */
  function dropHar1Dependency(): void {
    writeJson(path.join(tempDir, 'entry', 'oh-package.json5'), {
      name: '@app/entry',
      version: '1.0.0',
      main: 'Index.ets',
      dependencies: { libfoo: '1.0.0', '@ohos.worker': '1.0.0' },
      dynamicDependencies: { libdyn: '1.0.0' },
    });
  }

  function entryFileOf(model: ProjectMetadata, relativePath: string): SourceFile | undefined {
    return (model.sources.get('@app/entry') ?? []).find(
      (file) => file.path === path.join(tempDir, 'entry', relativePath),
    );
  }

  async function loadError(projectRoot: string): Promise<ModelFindingsError> {
    try {
      await loadProjectMetadata(projectRoot);
    } catch (err) {
      return err as ModelFindingsError;
    }
    throw new Error('expected loadProjectMetadata to reject');
  }

  it('loads the full-fact model of a synthetic project', async () => {
    writeProject();
    const model = await loadProjectMetadata(tempDir);

    // Project manifests stay raw.
    expect(model.projectRoot).toBe(tempDir);
    expect(model.app.app?.bundleName).toBe('com.example.app');
    expect(model.buildProfile.modules?.map((module) => module.name)).toEqual(['entry', 'har1']);

    // All modules: in-project in declaration order, then external in discovery order.
    expect(model.modules.all.map((module) => module.packageName)).toEqual([
      '@app/entry',
      '@app/har1',
      'libfoo',
      'libdyn',
    ]);
    expect([...model.modules.byPackageName.keys()]).toEqual(['@app/entry', '@app/har1', 'libfoo', 'libdyn']);

    // The entry module: identity, type, language, entry, version, target table.
    const entry = model.modules.byPackageName.get('@app/entry');
    expect(entry).toMatchObject({
      name: 'entry',
      packageName: '@app/entry',
      origin: 'project',
      type: 'entry',
      language: LANGUAGE.HYBRID, // .ats and .ets sources side by side
      rootDir: path.join(tempDir, 'entry'),
      entryFile: path.join(tempDir, 'entry', 'Index.ets'),
      version: '1.0.0',
    });
    expect(entry?.targets).toEqual([
      { name: 'default', sourceRoots: ['src/main'], isTest: false },
      { name: 'ohosTest', sourceRoots: ['src/ohosTest'], isTest: true },
      { name: 'vip', sourceRoots: ['src/vip', 'src/main'], isTest: false },
    ]);

    // The har module.
    expect(model.modules.byPackageName.get('@app/har1')).toMatchObject({
      name: 'har1',
      origin: 'project',
      type: 'har',
      language: LANGUAGE.DYNAMIC,
      entryFile: path.join(tempDir, 'har1', 'Index.ets'),
      version: '2.0.0',
    });

    // The external modules: the linked package dedupes to the root installation.
    const libfoo = model.modules.byPackageName.get('libfoo');
    expect(libfoo).toMatchObject({
      name: 'libfoo',
      packageName: 'libfoo',
      origin: 'external',
      type: 'har',
      language: LANGUAGE.DYNAMIC,
      entryFile: path.join(tempDir, 'oh_modules', 'libfoo', 'Index.ets'),
      version: '1.0.0',
      targets: [{ name: 'default', sourceRoots: ['.'], isTest: false }],
    });
    expect(libfoo?.rootDir).toBe(fs.realpathSync(path.join(tempDir, 'oh_modules', 'libfoo')));
    expect(model.modules.byPackageName.get('libdyn')).toMatchObject({
      origin: 'external',
      type: undefined, // no src/main/module.json5 installed
      entryFile: undefined, // no main declared
      version: '3.0.0',
      language: LANGUAGE.DYNAMIC, // no sources → the model default
    });

    // Sources: keyed by package name, attributed per target, entry marked.
    expect([...model.sources.keys()].sort()).toEqual(['@app/entry', '@app/har1', 'libdyn', 'libfoo']);
    const entryFiles = model.sources.get('@app/entry') ?? [];
    expect(entryFiles.map((file) => path.relative(path.join(tempDir, 'entry'), file.path))).toEqual([
      'BuildProfile.ets',
      'Index.ets',
      'src/main/ets/a.ets',
      'src/main/ets/b.ats',
      'src/ohosTest/t.ets',
      'src/vip/v.ets',
    ]);
    expect(entryFileOf(model, 'src/main/ets/a.ets')?.targets).toEqual(['default', 'vip']);
    expect(entryFileOf(model, 'src/main/ets/b.ats')?.targets).toEqual(['default', 'vip']);
    expect(entryFileOf(model, 'src/vip/v.ets')?.targets).toEqual(['vip']);
    expect(entryFileOf(model, 'src/ohosTest/t.ets')?.targets).toEqual(['ohosTest']);
    expect(entryFileOf(model, 'Index.ets')?.targets).toEqual(['default', 'vip']);
    expect(entryFileOf(model, 'Index.ets')?.isEntry).toBe(true);
    expect(entryFileOf(model, 'BuildProfile.ets')?.targets).toEqual(['default', 'vip']);
    expect((model.sources.get('libdyn') ?? []).length).toBe(0);

    // The dependency graph: edges by package name, SDK leaves by name.
    expect(model.dependencies.edges).toEqual([
      { from: '@app/entry', to: 'libfoo', vocabularies: ['dependencies'] },
      { from: '@app/entry', to: '@app/har1', vocabularies: ['dependencies'] },
      { from: '@app/entry', to: 'libdyn', vocabularies: ['dynamicDependencies'] },
    ]);
    expect(model.dependencies.sdkNamespaces.get('@app/entry')).toEqual(new Set(['@ohos.worker']));
  });

  it('fails with a finding when a declared dependency is not installed', async () => {
    writeProject();
    fs.rmSync(path.join(tempDir, 'oh_modules', 'libdyn'), { recursive: true });

    const error = await loadError(tempDir);

    expect(error).toBeInstanceOf(ModelFindingsError);
    expect(error.findings.length).toBe(1);
    expect(error.findings[0]?.message).toContain('libdyn');
    expect(error.findings[0]?.message).toContain('not installed');
    expect(error.findings[0]?.filePath).toBe(path.join(tempDir, 'entry', 'oh-package.json5'));
  });

  it('fails with a finding when two modules declare the same package name', async () => {
    writeProject();
    dropHar1Dependency();
    writeJson(path.join(tempDir, 'har1', 'oh-package.json5'), {
      name: '@app/entry',
      version: '2.0.0',
      main: 'Index.ets',
    });

    const error = await loadError(tempDir);

    expect(error.findings.length).toBe(1);
    expect(error.findings[0]?.message).toContain('Duplicate package name');
    expect(error.findings[0]?.filePath).toBe(path.join(tempDir, 'har1', 'oh-package.json5'));
  });

  it('fails with a finding when a module manifest cannot be loaded', async () => {
    writeProject();
    dropHar1Dependency();
    fs.rmSync(path.join(tempDir, 'har1', 'src', 'main', 'module.json5'));

    const error = await loadError(tempDir);

    expect(error.findings.length).toBe(1);
    expect(error.findings[0]?.message).toContain('har1');
    expect(error.findings[0]?.message).toContain('module.json5');
  });

  it('fails with a finding when a module declares no package name', async () => {
    writeProject();
    dropHar1Dependency();
    writeJson(path.join(tempDir, 'har1', 'oh-package.json5'), { version: '2.0.0', main: 'Index.ets' });

    const error = await loadError(tempDir);

    expect(error.findings.length).toBe(1);
    expect(error.findings[0]?.message).toContain('declares no package name');
    expect(error.findings[0]?.filePath).toBe(path.join(tempDir, 'har1', 'oh-package.json5'));
  });

  it('fails immediately when the project root is not a DevEco Studio project', async () => {
    await expect(loadProjectMetadata(tempDir)).rejects.toMatchObject({ name: 'AppJsonLoadError' });
  });

  it('normalizes a non-canonical project root (trailing separator, dot segments)', async () => {
    writeProject();
    // A trailing separator and dot segments must not leak into the model.
    const rawRoot = path.join(tempDir, '.', path.sep);

    const model = await loadProjectMetadata(rawRoot);

    expect(model.projectRoot).toBe(tempDir);
    expect(model.modules.byPackageName.get('@app/entry')?.rootDir).toBe(path.join(tempDir, 'entry'));
    // The external closure still resolves through the normalized root.
    expect(model.modules.byPackageName.get('libfoo')).toBeDefined();
    expect(model.modules.byPackageName.get('libdyn')).toBeDefined();
  });

  it('normalizes a project root with .. segments', async () => {
    writeProject();

    const model = await loadProjectMetadata(path.join(tempDir, 'entry', '..', 'har1', '..'));

    expect(model.projectRoot).toBe(tempDir);
    expect(model.modules.all.map((module) => module.packageName)).toEqual([
      '@app/entry',
      '@app/har1',
      'libfoo',
      'libdyn',
    ]);
  });

  it('resolves backslash-declared manifest paths (srcPath, main) on every platform', async () => {
    writeProject();
    // A Windows-written project declares backslash separators in its manifests.
    writeJson(path.join(tempDir, 'build-profile.json5'), {
      app: { products: [{ name: 'default', compatibleSdkVersion: '5.0.2(14)', runtimeOS: 'HarmonyOS' }] },
      modules: [{ name: 'entry', srcPath: '.\\entry' }],
    });
    writeJson(path.join(tempDir, 'entry', 'oh-package.json5'), {
      name: '@app/entry',
      version: '1.0.0',
      main: '.\\Index.ets',
      dependencies: { '@ohos.worker': '1.0.0' },
    });

    const model = await loadProjectMetadata(tempDir);

    const entry = model.modules.byPackageName.get('@app/entry');
    expect(entry?.rootDir).toBe(path.join(tempDir, 'entry'));
    expect(entry?.entryFile).toBe(path.join(tempDir, 'entry', 'Index.ets'));
    expect(entryFileOf(model, 'Index.ets')?.isEntry).toBe(true);
  });
});
