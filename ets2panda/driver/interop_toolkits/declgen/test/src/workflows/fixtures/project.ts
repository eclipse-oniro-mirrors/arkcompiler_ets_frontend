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
import * as os from 'node:os';
import * as path from 'node:path';

export function createTestProject(): { tempDir: string; projectRoot: string; sdkDir: string } {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'declgen-generation-plan-'));
  const projectRoot = path.join(tempDir, 'project');
  const sdkDir = path.join(tempDir, 'sdk');
  writeProject(projectRoot);
  writeSdkComponent(sdkDir, '5.0.2');
  fs.writeFileSync(path.join(projectRoot, 'local.properties'), `sdk.dir=${sdkDir}\n`, 'utf-8');
  return { tempDir, projectRoot, sdkDir };
}

function writeProject(projectRoot: string): void {
  writeJson(path.join(projectRoot, 'AppScope', 'app.json5'), {});
  writeJson(path.join(projectRoot, 'build-profile.json5'), {
    app: {
      products: [{ name: 'default', runtimeOS: 'OpenHarmony', compatibleSdkVersion: '5.0.2', arkTSVersion: '1.2' }],
    },
    modules: [
      { name: 'entry', srcPath: './entry' },
      { name: 'library', srcPath: './library' },
    ],
  });
  writeModule(projectRoot, 'entry', 'com.example.entry', 'phone');
  writeModule(projectRoot, 'library', 'com.example.library', 'vip');
}

export function writeModule(projectRoot: string, name: string, packageName: string, target: string): void {
  const moduleRoot = path.join(projectRoot, name);
  writeJson(path.join(moduleRoot, 'oh-package.json5'), { name: packageName });
  writeJson(path.join(moduleRoot, 'build-profile.json5'), { targets: [{ name: target }] });
  writeJson(path.join(moduleRoot, 'src', 'main', 'module.json5'), {
    module: { name, type: name === 'entry' ? 'entry' : 'har' },
  });
}

function writeSdkComponent(sdkDir: string, apiVersion: string): void {
  const ets = path.join(sdkDir, apiVersion, 'ets');
  fs.mkdirSync(path.join(ets, 'static', 'api'), { recursive: true });
  fs.mkdirSync(path.join(ets, 'static', 'build-tools', 'ets2panda'), { recursive: true });
  fs.mkdirSync(path.join(ets, 'dynamic', 'api'), { recursive: true });
  fs.mkdirSync(path.join(ets, 'dynamic', 'build-tools', 'ets-loader'), { recursive: true });
  writeJson(path.join(ets, 'oh-uni-package.json'), {
    path: 'ets',
    displayName: 'ArkTS',
    version: '5.0.5.100',
    apiVersion,
  });
}

export function writeNewSdkComponents(sdkDir: string, apiVersion: string): void {
  const ets = path.join(sdkDir, apiVersion, 'ets');
  const ats = path.join(sdkDir, apiVersion, 'ats');
  writeLanguageRoot(ets, false);
  writeLanguageRoot(ats, true);
  writeJson(path.join(ets, 'oh-uni-package.json'), {
    path: 'ets',
    displayName: 'ArkTS',
    version: '5.0.5.100',
    apiVersion,
  });
  writeJson(path.join(ats, 'oh-uni-package.json'), {
    path: 'ats',
    displayName: 'ArkTS-Sta',
    version: '5.0.5.100',
    apiVersion,
  });
}

export function writeUnifiedSdkComponents(sdkDir: string): void {
  for (const [side, component] of [
    ['openharmony', 'ets'],
    ['openharmony', 'ats'],
  ] as const) {
    const root = path.join(sdkDir, 'default', side, component);
    writeLanguageRoot(root, component === 'ats');
    writeJson(path.join(root, 'oh-uni-package.json'), {
      path: component,
      displayName: component,
      version: '5.0.5.100',
      apiVersion: '5.0.2',
    });
  }
  writeJson(path.join(sdkDir, 'default', 'hms', 'ets', 'uni-package.json'), {
    path: 'ets',
    displayName: 'ArkTS',
    version: '5.0.5.100',
    apiVersion: '5.0.2',
  });
}

export function writeLegacySide(ets: string): void {
  writeLanguageRoot(path.join(ets, 'static'), true);
  writeLanguageRoot(path.join(ets, 'dynamic'), false);
}

function writeLanguageRoot(root: string, isStatic: boolean): void {
  for (const prefix of ['api', 'kits', 'arkts']) {
    fs.mkdirSync(path.join(root, prefix), { recursive: true });
  }
  fs.mkdirSync(path.join(root, 'build-tools', isStatic ? 'ets2panda' : 'ets-loader'), { recursive: true });
  const plugin = isStatic
    ? path.join(root, 'build-tools', 'ui-plugins/lib/interop-plugins/index.js')
    : path.join(root, 'build-tools', 'ets-loader/lib/process_interop_ui.js');
  fs.mkdirSync(path.dirname(plugin), { recursive: true });
  fs.writeFileSync(plugin, '');
  const interop = path.join(root, 'build-tools', 'interop');
  fs.mkdirSync(path.join(isStatic ? path.join(interop, 'declaration') : interop, 'api'), { recursive: true });
}

export function writeJson(filePath: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf-8');
}
