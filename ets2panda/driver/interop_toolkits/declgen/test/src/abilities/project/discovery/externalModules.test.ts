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

import {
  isSdkNamespaceName,
  resolveProjectDependencies,
} from '../../../../../src/abilities/project/discovery/externalModules';
import type { ProjectModuleInput } from '../../../../../src/abilities/project/discovery/externalModules';
import { defaultManifestLoaders } from '../../../../../src/abilities/project/discovery/manifests';
import type { OhPackage } from '../../../../../src/abilities/project/discovery/manifests';

describe('dependency resolution', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'declgen-external-test-'));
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

  function input(packageName: string, rootDir: string, ohPackage: OhPackage = {}): ProjectModuleInput {
    return { packageName, rootDir, ohPackage };
  }

  function installPackage(packageDir: string, ohPackage: OhPackage): string {
    writeJson(path.join(packageDir, 'oh-package.json5'), ohPackage);
    write(path.join(packageDir, 'Index.ets'), '');
    return packageDir;
  }

  function installProjectPackage(name: string, ohPackage: OhPackage): string {
    return installPackage(path.join(tempDir, 'oh_modules', name), ohPackage);
  }

  function resolveAll(projectRoot: string, modules: readonly ProjectModuleInput[]) {
    return resolveProjectDependencies(projectRoot, modules, defaultManifestLoaders);
  }

  describe('isSdkNamespaceName', () => {
    it('recognizes dot-form scoped names as SDK namespaces', () => {
      expect(isSdkNamespaceName('@ohos.worker')).toBe(true);
      expect(isSdkNamespaceName('@kit.ArkUI')).toBe(true);
      expect(isSdkNamespaceName('@hms.core')).toBe(true);
    });

    it('treats slash-form, plain and dotted names as package names', () => {
      expect(isSdkNamespaceName('@ohos/hypium')).toBe(false);
      expect(isSdkNamespaceName('@types/node')).toBe(false);
      expect(isSdkNamespaceName('libfoo')).toBe(false);
      expect(isSdkNamespaceName('lib.name')).toBe(false);
    });
  });

  it('resolves a declared name to the in-project module first, shadowing installed namesakes', async () => {
    const entryDir = path.join(tempDir, 'entry');
    const sharedDir = path.join(tempDir, 'shared');
    // An installed namesake exists — it must never be read.
    installProjectPackage('shared', { name: 'shared', version: '9.9.9' });

    const resolution = await resolveAll(tempDir, [
      input('@app/entry', entryDir, { name: '@app/entry', dependencies: { shared: 'file:../shared' } }),
      input('shared', sharedDir, { name: 'shared' }),
    ]);

    expect(resolution.externals).toEqual([]);
    expect(resolution.findings).toEqual([]);
    expect(resolution.declarations).toEqual([
      {
        from: '@app/entry',
        name: 'shared',
        vocabulary: 'dependencies',
        target: { kind: 'project', packageName: 'shared' },
      },
    ]);
  });

  it('records dot-form names as SDK leaves without touching oh_modules', async () => {
    const resolution = await resolveAll(tempDir, [
      input('@app/entry', path.join(tempDir, 'entry'), {
        name: '@app/entry',
        dependencies: { '@ohos.worker': '1.0.0' },
        dynamicDependencies: { '@kit.ArkUI': '1.0.0' },
      }),
    ]);

    expect(resolution.externals).toEqual([]);
    expect(resolution.findings).toEqual([]);
    expect(resolution.declarations).toEqual([
      { from: '@app/entry', name: '@ohos.worker', vocabulary: 'dependencies', target: { kind: 'sdk' } },
      {
        from: '@app/entry',
        name: '@kit.ArkUI',
        vocabulary: 'dynamicDependencies',
        target: { kind: 'sdk' },
      },
    ]);
  });

  it('resolves through the oh_modules walk-up and dedupes symlinked installations by real path', async () => {
    const entryDir = path.join(tempDir, 'entry');
    const featureDir = path.join(tempDir, 'feature');
    const libfooDir = installProjectPackage('libfoo', { name: 'libfoo', version: '1.0.0', main: 'Index.ets' });
    // Module-level oh_modules entries symlink to the root installation.
    fs.mkdirSync(path.join(entryDir, 'oh_modules'), { recursive: true });
    fs.symlinkSync(libfooDir, path.join(entryDir, 'oh_modules', 'libfoo'));
    fs.mkdirSync(path.join(featureDir, 'oh_modules'), { recursive: true });
    fs.symlinkSync(libfooDir, path.join(featureDir, 'oh_modules', 'libfoo'));

    const resolution = await resolveAll(tempDir, [
      input('@app/entry', entryDir, { name: '@app/entry', dependencies: { libfoo: '1.0.0' } }),
      input('@app/feature', featureDir, { name: '@app/feature', dependencies: { libfoo: '1.0.0' } }),
    ]);

    expect(resolution.findings).toEqual([]);
    expect(resolution.externals.length).toBe(1);
    expect(resolution.externals[0]?.rootDir).toBe(fs.realpathSync(libfooDir));
    expect(resolution.externals[0]?.packageName).toBe('libfoo');
    expect(resolution.declarations).toEqual([
      {
        from: '@app/entry',
        name: 'libfoo',
        vocabulary: 'dependencies',
        target: { kind: 'external', packageName: 'libfoo' },
      },
      {
        from: '@app/feature',
        name: 'libfoo',
        vocabulary: 'dependencies',
        target: { kind: 'external', packageName: 'libfoo' },
      },
    ]);
  });

  it('follows the dependencies of external modules and terminates on cycles', async () => {
    installProjectPackage('libfoo', { name: 'libfoo', version: '1.0.0', dependencies: { libbar: '1.0.0' } });
    installProjectPackage('libbar', { name: 'libbar', version: '2.0.0', dependencies: { libfoo: '1.0.0' } });

    const resolution = await resolveAll(tempDir, [
      input('@app/entry', path.join(tempDir, 'entry'), {
        name: '@app/entry',
        dependencies: { libfoo: '1.0.0' },
      }),
    ]);

    expect(resolution.findings).toEqual([]);
    expect(resolution.externals.map((external) => external.packageName).sort()).toEqual(['libbar', 'libfoo']);
    expect(resolution.declarations).toEqual([
      {
        from: '@app/entry',
        name: 'libfoo',
        vocabulary: 'dependencies',
        target: { kind: 'external', packageName: 'libfoo' },
      },
      {
        from: 'libfoo',
        name: 'libbar',
        vocabulary: 'dependencies',
        target: { kind: 'external', packageName: 'libbar' },
      },
      {
        from: 'libbar',
        name: 'libfoo',
        vocabulary: 'dependencies',
        target: { kind: 'external', packageName: 'libfoo' },
      },
    ]);
  });

  it('reports an uninstalled dependency as a finding', async () => {
    const entryDir = path.join(tempDir, 'entry');

    const resolution = await resolveAll(tempDir, [
      input('@app/entry', entryDir, { name: '@app/entry', dependencies: { missing: '1.0.0' } }),
    ]);

    expect(resolution.externals).toEqual([]);
    expect(resolution.declarations).toEqual([]);
    expect(resolution.findings.length).toBe(1);
    expect(resolution.findings[0]?.message).toContain("'missing'");
    expect(resolution.findings[0]?.message).toContain('not installed');
    expect(resolution.findings[0]?.filePath).toBe(path.join(entryDir, 'oh-package.json5'));
  });

  it('stops the oh_modules walk-up at the project root boundary', async () => {
    // Installed at another module's level only — not visible to the entry module.
    installPackage(path.join(tempDir, 'feature', 'oh_modules', 'x'), { name: 'x' });

    const resolution = await resolveAll(tempDir, [
      input('@app/entry', path.join(tempDir, 'entry'), {
        name: '@app/entry',
        dependencies: { x: '1.0.0' },
      }),
    ]);

    expect(resolution.externals).toEqual([]);
    expect(resolution.findings.length).toBe(1);
    expect(resolution.findings[0]?.message).toContain('not installed');
  });

  it('reports a package name that reaches two installed instances', async () => {
    const entryDir = path.join(tempDir, 'entry');
    const featureDir = path.join(tempDir, 'feature');
    // The module-level installation wins for the entry module, the root one for
    // the feature module; both are real directories, not symlinked together.
    const entryLevel = installPackage(path.join(entryDir, 'oh_modules', 'x'), { name: 'x', version: '1.0.0' });
    installProjectPackage('x', { name: 'x', version: '2.0.0' });

    const resolution = await resolveAll(tempDir, [
      input('@app/entry', entryDir, { name: '@app/entry', dependencies: { x: '1.0.0' } }),
      input('@app/feature', featureDir, { name: '@app/feature', dependencies: { x: '1.0.0' } }),
    ]);

    expect(resolution.findings.length).toBe(1);
    expect(resolution.findings[0]?.message).toContain("'x'");
    expect(resolution.findings[0]?.message).toContain('two installed instances');
    expect(resolution.declarations.map((declaration) => declaration.from)).toEqual(['@app/entry']);
    expect(resolution.externals.length).toBe(1);
    expect(resolution.externals[0]?.rootDir).toBe(fs.realpathSync(entryLevel));
  });

  it('reports an installed package that declares an in-project package name', async () => {
    installProjectPackage('libfoo', { name: 'shared' }); // manifest name collides with an in-project package

    const resolution = await resolveAll(tempDir, [
      input('@app/entry', path.join(tempDir, 'entry'), {
        name: '@app/entry',
        dependencies: { libfoo: '1.0.0' },
      }),
      input('shared', path.join(tempDir, 'shared'), { name: 'shared' }),
    ]);

    expect(resolution.externals).toEqual([]);
    expect(resolution.declarations).toEqual([]);
    expect(resolution.findings.length).toBe(1);
    expect(resolution.findings[0]?.message).toContain("'shared'");
  });

  it('reports an installed package without an oh-package manifest', async () => {
    write(path.join(tempDir, 'oh_modules', 'broken', 'Index.ets'), '');

    const resolution = await resolveAll(tempDir, [
      input('@app/entry', path.join(tempDir, 'entry'), {
        name: '@app/entry',
        dependencies: { broken: '1.0.0' },
      }),
    ]);

    expect(resolution.externals).toEqual([]);
    expect(resolution.declarations).toEqual([]);
    expect(resolution.findings.length).toBe(1);
    expect(resolution.findings[0]?.message).toContain('oh-package.json5');
  });

  it('silently ignores self-references and never resolves devDependencies', async () => {
    const resolution = await resolveAll(tempDir, [
      input('@app/entry', path.join(tempDir, 'entry'), {
        name: '@app/entry',
        dependencies: { '@app/entry': 'file:.' },
        devDependencies: { libdev: '1.0.0' },
      }),
    ]);

    expect(resolution.externals).toEqual([]);
    expect(resolution.declarations).toEqual([]);
    expect(resolution.findings).toEqual([]);
  });
});
