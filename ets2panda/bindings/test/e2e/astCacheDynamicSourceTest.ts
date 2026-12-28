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

import fs from 'fs';
import path from 'path';
import { getMultiModuleLsp } from '../utils';
import { ModuleDescriptor } from '../../src/lsp/generateBuildConfig';
import { BuildConfig } from '../../src/common/types';
import { ModuleInfo } from '../../src/common/types';
import { Lsp } from '../../src/lsp/lsp_helper';
import { ArkTSConfigGenerator } from '../../src/common/arkTSConfigGenerator';

// A dynamic interop source must not become a root file of the shared static simultaneous
// context: a static->dynamic import would bind to the in-context source program and shadow
// the generated declaration (.d.ets/.d.ats) until an idle recycle rebuilds the context.
// isStaticArkTsSource is the predicate initAstCache uses to filter defaultFiles; the
// dynamic source set derives from the arktsconfig dependencies' sourceFilePath fields.
describe('astCacheDynamicSourceTest', () => {
  const projectName = 'astCacheDynamicSource';
  const projectRoot = path.resolve('test/testcases', projectName);
  const moduleRoot = path.join(projectRoot, 'entry');
  const etsRoot = path.join(moduleRoot, 'src/main/ets');
  const staticFile = path.join(etsRoot, 'Index.ets');
  const dynamicFile = path.join(etsRoot, 'dynamic/DynamicProvider.ets');
  const plainFile = path.join(etsRoot, 'Plain.ets');
  const manifestDir = path.join(moduleRoot, 'build/declgen');
  const manifestPath = path.join(manifestDir, 'decl-fileInfo.json');

  // Internal view of the predicate and the config-derived dynamic source set.
  type LspInternals = {
    moduleInfos: Record<string, ModuleInfo>;
    isStaticArkTsSource(file: string): boolean;
    selectStaticRootFiles(candidates: string[]): string[];
    getDynamicInteropSources(): Set<string>;
    dynamicInteropSources?: Set<string>;
    dynamicDeclDependenciesCache: Map<string, Record<string, { path?: string; sourceFilePath?: string }>>;
    arkTsConfigBaseUrls: Map<string, string>;
    normalizePathForComparison(file: string): string;
  };
  const internals = (lsp: Lsp): LspInternals => lsp as unknown as LspInternals;

  const stageModule = (withManifest: boolean, withPlain: boolean): void => {
    fs.rmSync(projectRoot, { recursive: true, force: true });
    fs.mkdirSync(path.join(etsRoot, 'dynamic'), { recursive: true });
    fs.writeFileSync(staticFile,
      "'use static';\nimport { DynHelper } from './dynamic/DynamicProvider';\n" +
      'export function use(): number { return DynHelper(); }\n');
    // Dynamic interop source: no 'use static' directive.
    fs.writeFileSync(dynamicFile, 'export function DynHelper(): number { return 1; }\n');
    if (withPlain) {
      // Pure static file that legitimately omits the redundant 'use static' directive.
      fs.writeFileSync(plainFile, 'export function plain(): number { return 2; }\n');
    }
    fs.writeFileSync(path.join(moduleRoot, 'oh-package.json5'), '{ "name": "entry", "version": "1.0.0" }');
    if (withManifest) {
      fs.mkdirSync(manifestDir, { recursive: true });
      fs.writeFileSync(manifestPath, JSON.stringify({
        files: {
          'dynamic/DynamicProvider': {
            declPath: 'DynamicProvider.d.ets',
            filePath: 'src/main/ets/dynamic/DynamicProvider.ets'
          }
        }
      }));
    }
  };

  // The generator materializes the manifest into the config's dependencies (parseDeclFile);
  // the test seeds the same shape into the dependencies cache so the predicate is exercised
  // without a full config regeneration.
  const seedDependencies = (lsp: Lsp, withDynamicEntry: boolean): void => {
    const info = internals(lsp);
    const deps: Record<string, { path?: string; sourceFilePath?: string }> = {};
    if (withDynamicEntry) {
      deps['entry/dynamic/DynamicProvider'] = {
        path: 'DynamicProvider.d.ets',
        sourceFilePath: dynamicFile
      };
    }
    Object.values(info.moduleInfos).forEach((m) => {
      info.dynamicDeclDependenciesCache.set(m.arktsConfigFile, deps);
      info.arkTsConfigBaseUrls.set(m.arktsConfigFile, m.moduleRootPath);
    });
    info.dynamicInteropSources = undefined;
  };

  const buildLsp = (arktsversion: string, withDynamicEntry: boolean): Lsp => {
    const modules: ModuleDescriptor[] = [
      { name: 'entry', moduleType: 'har', srcPath: 'entry', arktsversion } as ModuleDescriptor
    ];
    const lsp = getMultiModuleLsp(projectName, modules, []);
    seedDependencies(lsp, withDynamicEntry);
    return lsp;
  };

  afterEach(() => {
    fs.rmSync(projectRoot, { recursive: true, force: true });
    fs.rmSync(path.resolve('test/testcases/.idea/.deveco', projectName), { recursive: true, force: true });
  });

  test('1.2 module excludes a dynamic interop source listed in the declaration dependencies', () => {
    stageModule(true, false);
    const lsp = buildLsp('1.2', true);
    const info = internals(lsp);
    // The module is declared 1.2 (not hybrid): the module-level language alone must not
    // keep the dynamic source in the static set.
    const languages = Object.values(info.moduleInfos).map((m) => m.language);
    expect(languages).toContain('1.2');
    expect(info.getDynamicInteropSources().has(info.normalizePathForComparison(dynamicFile))).toBe(true);
    expect(info.isStaticArkTsSource(staticFile)).toBe(true);
    expect(info.isStaticArkTsSource(dynamicFile)).toBe(false);
    lsp.dispose();
  });

  test('1.2 module keeps a pure static file without the directive when not in the dependencies', () => {
    stageModule(false, true);
    const lsp = buildLsp('1.2', false);
    const info = internals(lsp);
    // No dependency entry: absence of 'use static' alone must not exclude a pure 1.2 file.
    expect(info.isStaticArkTsSource(staticFile)).toBe(true);
    expect(info.isStaticArkTsSource(plainFile)).toBe(true);
    lsp.dispose();
  });

  test('hybrid module classifies per file: static kept, dynamic excluded', () => {
    // No arktsversion override: the mix of a 'use static' file and a directive-less file
    // makes the module hybrid, so the per-file scan decides.
    stageModule(false, false);
    const lsp = getMultiModuleLsp(projectName,
      [{ name: 'entry', moduleType: 'har', srcPath: 'entry' }], []);
    const info = internals(lsp);
    expect(info.isStaticArkTsSource(staticFile)).toBe(true);
    expect(info.isStaticArkTsSource(dynamicFile)).toBe(false);
    lsp.dispose();
  });

  test('dynamic source set is rebuilt after the dependencies cache is invalidated', () => {
    stageModule(true, false);
    const lsp = buildLsp('1.2', true);
    const info = internals(lsp);
    expect(info.isStaticArkTsSource(dynamicFile)).toBe(false);
    // Simulate a config sync that drops the dynamic entry (e.g. the file became static):
    // clearing the caches must rebuild the set, not serve the stale one.
    info.dynamicDeclDependenciesCache.clear();
    info.arkTsConfigBaseUrls.clear();
    info.dynamicInteropSources = undefined;
    seedDependencies(lsp, false);
    expect(info.getDynamicInteropSources().size).toBe(0);
    expect(info.isStaticArkTsSource(dynamicFile)).toBe(true);
    lsp.dispose();
  });

  test('pure dynamic default module keeps a non-empty root set (fallback)', () => {
    // A 1.1 default module has no static source at all: initAstCache must still get a
    // non-empty root set for the simultaneous context, so the filter falls back to the
    // candidates. The static->dynamic shadowing is inherent there (no static consumer).
    fs.rmSync(projectRoot, { recursive: true, force: true });
    fs.mkdirSync(etsRoot, { recursive: true });
    fs.writeFileSync(staticFile, 'export function dyn(): number { return 1; }\n');
    fs.writeFileSync(path.join(moduleRoot, 'oh-package.json5'), '{ "name": "entry", "version": "1.0.0" }');
    const lsp = getMultiModuleLsp(projectName,
      [{ name: 'entry', moduleType: 'har', srcPath: 'entry', arktsversion: '1.1' } as ModuleDescriptor], []);
    const info = internals(lsp);
    expect(info.isStaticArkTsSource(staticFile)).toBe(false);
    // Exercise the production root-set selection initAstCache uses: empty static set ->
    // candidates keep the simultaneous context buildable.
    const candidates = Object.keys(info.moduleInfos);
    const defaultFiles = info.selectStaticRootFiles(candidates);
    expect(defaultFiles).toEqual(candidates);
    lsp.dispose();
  });

  test('generator materializes the staged manifest into config dependencies (no seed)', () => {
    // Integration: no cache seeding - the config generator must itself read the staged
    // decl manifest and write sourceFilePath into the arktsconfig dependencies, which
    // getDynamicInteropSources then consumes.
    stageModule(true, false);
    const lsp = getMultiModuleLsp(projectName,
      [{ name: 'entry', moduleType: 'har', srcPath: 'entry', arktsversion: '1.2' } as ModuleDescriptor], []);
    const info = internals(lsp);
    // Point the module at the staged manifest and regenerate its config from it.
    Object.values(info.moduleInfos).forEach((m) => { m.declFilesPath = manifestPath; });
    const buildConfig = (lsp as unknown as { buildConfigs: Record<string, BuildConfig> }).buildConfigs['entry'];
    const generator = ArkTSConfigGenerator.getGenerator(buildConfig, info.moduleInfos);
    Object.values(info.moduleInfos).forEach((m) => generator.writeArkTSConfigFile(m));
    info.dynamicDeclDependenciesCache.clear();
    info.arkTsConfigBaseUrls.clear();
    info.dynamicInteropSources = undefined;
    const sources = info.getDynamicInteropSources();
    expect(sources.has(info.normalizePathForComparison(dynamicFile))).toBe(true);
    expect(info.isStaticArkTsSource(dynamicFile)).toBe(false);
    lsp.dispose();
  });
});
