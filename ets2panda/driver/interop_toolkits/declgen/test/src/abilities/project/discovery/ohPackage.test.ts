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

import type { OhPackage } from '../../../../../src/abilities/project/discovery/manifests';

describe('OhPackage', () => {
  test('accepts a module-level oh-package.json5 manifest', () => {
    // Shape of the module manifests used by the bindings test projects,
    // extended with the optional fields from the OHPM specification.
    const manifest: OhPackage = {
      name: 'entry',
      version: '1.0.0',
      description: 'Please describe the basic information.',
      keywords: ['tools', 'project'],
      author: { name: 'Dev', email: 'dev@example.com', url: 'https://example.com' },
      homepage: 'https://gitee.com/example/entry',
      repository: 'https://gitee.com/example/entry.git',
      license: 'Apache-2.0',
      main: './Index.ets',
      types: './Index.d.ets',
      'oh-exports': ['src', 'src/main/ets/components/MainPage.ets'],
      dependencies: {
        har: 'file:../har',
        '@ohos/axios': '1.2.3',
      },
      devDependencies: {
        '@ohos/hypium': '1.0.6',
      },
      dynamicDependencies: {},
      compatibleSdkVersion: '5.0.0',
      compatibleSdkType: 'OpenHarmony',
      obfuscated: false,
      nativeComponents: [
        {
          name: 'napi.so',
          compatibleSdkVersion: '5.0.0',
          compatibleSdkType: 'OpenHarmony',
        },
      ],
      artifactType: 'original',
      packageType: 'InterfaceHar',
      dependencyMode: 'loose',
    };

    expect(manifest.name).toBe('entry');
    expect(manifest.dependencies?.['har']).toBe('file:../har');
    expect(manifest.author).toEqual({ name: 'Dev', email: 'dev@example.com', url: 'https://example.com' });
    expect(manifest.nativeComponents?.[0]?.name).toBe('napi.so');
    expect(manifest['oh-exports']).toContain('src');
  });

  test('accepts a project-level oh-package.json5 manifest', () => {
    // Shape of the project-level manifest per the OHPM specification:
    // dependency management fields, no package identity.
    const manifest: OhPackage = {
      modelVersion: '6.1.1',
      description: 'Please describe the basic information.',
      dependencies: {},
      devDependencies: {
        '@ohos/hypium': '1.0.6',
      },
      dynamicDependencies: {
        shared: '@module:shared',
      },
      overrides: {
        foo: 'file:./libs/foo.har',
      },
      overrideDependencyMap: {
        bar: './oh-package-bar-overrides.json5',
      },
      exclusions: {
        '@ohos/lib1@1.0.0': ['@ohos/sub_lib1'],
      },
      parameterFile: './oh-package-params.json5',
      properties: {
        debug: {
          dependencies: {
            foo: 'file:./debug/foo',
          },
        },
      },
      scripts: {
        build: 'hvigorw assembleHap',
      },
      hooks: {
        preInstall: './hooks/pre-install.js',
      },
    };

    expect(manifest.modelVersion).toBe('6.1.1');
    expect(manifest.overrides?.['foo']).toBe('file:./libs/foo.har');
    expect(manifest.exclusions?.['@ohos/lib1@1.0.0']).toEqual(['@ohos/sub_lib1']);
    expect(manifest.hooks?.preInstall).toBe('./hooks/pre-install.js');
  });

  test('accepts the minimal manifests found in real projects', () => {
    const moduleManifest: OhPackage = {
      name: 'entry',
      description: '',
      main: '',
      version: '1.0.0',
      dependencies: {
        har: 'file:../har',
      },
    };
    const projectManifest: OhPackage = {
      modelVersion: '6.1.1',
      description: 'project manifest',
      dependencies: {},
    };

    expect(moduleManifest.name).toBe('entry');
    expect(projectManifest.modelVersion).toBe('6.1.1');
  });

  test('the author field accepts the string form', () => {
    const manifest: OhPackage = {
      name: 'entry',
      author: 'Dev <dev@example.com> (https://example.com)',
    };

    expect(manifest.author).toBe('Dev <dev@example.com> (https://example.com)');
  });
});
