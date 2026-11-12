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
  loadModuleJson,
  MODULE_JSON_FILE,
  ModuleJsonLoadError,
} from '../../../../../src/abilities/project/discovery/manifests';

describe('loadModuleJson', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'declgen-modulejson-test-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function writeModuleJson(moduleName: string, content: string): string {
    const srcMain = path.join(tempDir, moduleName, 'src', 'main');
    fs.mkdirSync(srcMain, { recursive: true });
    const filePath = path.join(srcMain, MODULE_JSON_FILE);
    fs.writeFileSync(filePath, content, 'utf-8');
    return filePath;
  }

  /** Awaits the load, asserts it rejected with the plain internal load error, and returns the error. */
  async function expectModuleJsonError(action: () => Promise<unknown>): Promise<ModuleJsonLoadError> {
    try {
      await action();
    } catch (err) {
      expect(err).toBeInstanceOf(ModuleJsonLoadError);
      expect(err).toBeInstanceOf(Error);
      return err as ModuleJsonLoadError;
    }
    throw new Error('expected the action to reject');
  }

  it('loads a HAR module descriptor', async () => {
    // Shape of bytecode_har/src/main/module.json5 in the sample projects.
    writeModuleJson(
      'har',
      [
        '{',
        '  "module": {',
        '    "name": "har",',
        '    "type": "har",',
        '    "deviceTypes": ["default", "tablet", "2in1"],',
        '    "routerMap": "$profile:router_map",',
        '  },',
        '}',
      ].join('\n'),
    );

    const moduleJson = await loadModuleJson(path.join(tempDir, 'har'));

    expect(moduleJson.module?.name).toBe('har');
    expect(moduleJson.module?.type).toBe('har');
    expect(moduleJson.module?.deviceTypes).toEqual(['default', 'tablet', '2in1']);
  });

  it('loads an entry module descriptor', async () => {
    // Shape of entry/src/main/module.json5 in the sample projects; the
    // abilities section is not modeled but must not disturb parsing.
    writeModuleJson(
      'entry',
      [
        '{',
        '  "module": {',
        '    "name": "entry",',
        '    "type": "entry",',
        '    "description": "$string:module_desc",',
        '    "abilities": [{ "name": "EntryAbility" }],',
        '  },',
        '}',
      ].join('\n'),
    );

    const moduleJson = await loadModuleJson(path.join(tempDir, 'entry'));

    expect(moduleJson.module?.name).toBe('entry');
    expect(moduleJson.module?.type).toBe('entry');
    expect(moduleJson.module?.description).toBe('$string:module_desc');
  });

  it('rejects with a plain load error when module.json5 is missing', async () => {
    const moduleDir = path.join(tempDir, 'entry');
    fs.mkdirSync(path.join(moduleDir, 'src', 'main'), { recursive: true });
    const missing = path.join(moduleDir, 'src', 'main', MODULE_JSON_FILE);

    const err = await expectModuleJsonError(() => loadModuleJson(moduleDir));

    expect(err.message).toContain(missing);
    expect(err.filePath).toBe(missing);
  });
});
