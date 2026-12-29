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
  BUILD_PROFILE_FILE,
  BuildProfileLoadError,
  loadModuleBuildProfile,
  loadProjectBuildProfile,
} from '../../../../../src/abilities/project/discovery/manifests';

describe('build-profile loaders', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'declgen-buildprofile-test-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function writeBuildProfile(directory: string, content: string): string {
    const filePath = path.join(directory, BUILD_PROFILE_FILE);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(filePath, content, 'utf-8');
    return filePath;
  }

  /** Awaits the load, asserts it rejected with the plain internal load error, and returns the error. */
  async function expectBuildProfileError(action: () => Promise<unknown>): Promise<BuildProfileLoadError> {
    try {
      await action();
    } catch (err) {
      expect(err).toBeInstanceOf(BuildProfileLoadError);
      expect(err).toBeInstanceOf(Error);
      return err as BuildProfileLoadError;
    }
    throw new Error('expected the action to reject');
  }

  describe('loadProjectBuildProfile', () => {
    // Shape of the real projects under test/sdk_test_projects/: products
    // with SDK strings, entry modules with target/product bindings and HAR
    // modules without targets; the buildOption on the buildModeSet entry
    // follows the official field documentation.
    const projectProfile = [
      '{',
      '  "app": {',
      '    "signingConfigs": [],',
      '    "products": [',
      '      {',
      '        "name": "default",',
      '        "signingConfig": "default",',
      '        "compatibleSdkVersion": "5.0.2(14)",',
      '        "runtimeOS": "HarmonyOS",',
      '        "buildOption": { "strictMode": { "useNormalizedOHMUrl": true } },',
      '      },',
      '    ],',
      '    "buildModeSet": [',
      '      { "name": "debug", "buildOption": { "arkOptions": { "buildProfileFields": { "mode": "debug" } } } },',
      '      { "name": "release" },',
      '    ],',
      '  },',
      '  "modules": [',
      '    {',
      '      "name": "entry",',
      '      "srcPath": "./entry",',
      '      "targets": [{ "name": "default", "applyToProducts": ["default"] }],',
      '    },',
      '    { "name": "source_har", "srcPath": "./source_har" },',
      '  ],',
      '}',
    ].join('\n');

    it('loads the project-level profile with products and modules', async () => {
      const filePath = writeBuildProfile(tempDir, projectProfile);

      const profile = await loadProjectBuildProfile(tempDir);

      expect(profile.app?.products).toEqual([
        {
          name: 'default',
          signingConfig: 'default',
          compatibleSdkVersion: '5.0.2(14)',
          runtimeOS: 'HarmonyOS',
          buildOption: { strictMode: { useNormalizedOHMUrl: true } },
        },
      ]);
      expect(profile.app?.buildModeSet?.map((mode) => mode.name)).toEqual(['debug', 'release']);
      expect(profile.app?.buildModeSet?.[0]?.buildOption).toEqual({
        arkOptions: { buildProfileFields: { mode: 'debug' } },
      });
      expect(profile.modules).toEqual([
        { name: 'entry', srcPath: './entry', targets: [{ name: 'default', applyToProducts: ['default'] }] },
        { name: 'source_har', srcPath: './source_har' },
      ]);
      expect(filePath).toBe(path.join(tempDir, BUILD_PROFILE_FILE));
    });

    it('loads the legacy SDK version fields placed directly under app', async () => {
      // Pre-API-12 projects put the SDK versions on app instead of products[];
      // shape from real-world repositories.
      writeBuildProfile(
        tempDir,
        [
          '{',
          '  "app": {',
          '    "compileSdkVersion": 9,',
          '    "compatibleSdkVersion": 9,',
          '    "products": [{ "name": "default", "signingConfig": "default" }],',
          '  },',
          '  "modules": [{ "name": "entry", "srcPath": "./entry" }],',
          '}',
        ].join('\n'),
      );

      const profile = await loadProjectBuildProfile(tempDir);

      expect(profile.app?.compileSdkVersion).toBe(9);
      expect(profile.app?.compatibleSdkVersion).toBe(9);
      expect(profile.app?.products?.[0]?.name).toBe('default');
    });

    it('rejects with a plain load error when the profile is missing', async () => {
      const missing = path.join(tempDir, BUILD_PROFILE_FILE);

      const err = await expectBuildProfileError(() => loadProjectBuildProfile(tempDir));

      expect(err.message).toContain(missing);
      expect(err.filePath).toBe(missing);
    });
  });

  describe('loadModuleBuildProfile', () => {
    // Shape of entry/build-profile.json5 in the real sample projects, plus
    // buildModeBinder and showInServiceCenter from the official field docs.
    const moduleProfile = [
      '{',
      '  "apiType": "stageMode",',
      '  "buildOption": {},',
      '  "buildOptionSet": [',
      '    {',
      '      "name": "release",',
      '      "arkOptions": { "obfuscation": { "ruleOptions": { "enable": false } } },',
      '    },',
      '  ],',
      '  "buildModeBinder": [',
      '    {',
      '      "buildModeName": "debug",',
      '      "mappings": [{ "buildOptionName": "release", "targetName": "default" }],',
      '    },',
      '  ],',
      '  "targets": [{ "name": "default" }, { "name": "ohosTest" }],',
      '  "showInServiceCenter": false,',
      '}',
    ].join('\n');

    it('loads the module-level profile with targets and build options', async () => {
      const moduleDir = path.join(tempDir, 'entry');
      writeBuildProfile(moduleDir, moduleProfile);

      const profile = await loadModuleBuildProfile(moduleDir);

      expect(profile.apiType).toBe('stageMode');
      expect(profile.buildOption).toEqual({});
      expect(profile.buildOptionSet?.[0]?.name).toBe('release');
      expect(profile.buildOptionSet?.[0]?.arkOptions).toEqual({
        obfuscation: { ruleOptions: { enable: false } },
      });
      expect(profile.buildModeBinder).toEqual([
        { buildModeName: 'debug', mappings: [{ buildOptionName: 'release', targetName: 'default' }] },
      ]);
      expect(profile.targets?.map((target) => target.name)).toEqual(['default', 'ohosTest']);
      expect(profile.showInServiceCenter).toBe(false);
    });

    it('loads the FA-model entryModules field', async () => {
      const moduleDir = path.join(tempDir, 'feature');
      writeBuildProfile(moduleDir, '{ "apiType": "faMode", "entryModules": ["entry"], }');

      const profile = await loadModuleBuildProfile(moduleDir);

      expect(profile.apiType).toBe('faMode');
      expect(profile.entryModules).toEqual(['entry']);
    });

    it('loads a profile with JSON5 syntax', async () => {
      const moduleDir = path.join(tempDir, 'har');
      writeBuildProfile(moduleDir, '\uFEFF{\n  // module profile\n  "apiType": "stageMode",\n}\n');

      const profile = await loadModuleBuildProfile(moduleDir);

      expect(profile.apiType).toBe('stageMode');
    });

    it('rejects with a plain load error when the profile is missing', async () => {
      const moduleDir = path.join(tempDir, 'entry');
      fs.mkdirSync(moduleDir, { recursive: true });
      const missing = path.join(moduleDir, BUILD_PROFILE_FILE);

      const err = await expectBuildProfileError(() => loadModuleBuildProfile(moduleDir));

      expect(err.message).toContain(missing);
      expect(err.filePath).toBe(missing);
    });
  });
});
