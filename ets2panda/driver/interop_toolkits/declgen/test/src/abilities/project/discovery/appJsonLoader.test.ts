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
  APP_JSON_FILE,
  APP_SCOPE_DIR,
  AppJsonLoadError,
  loadAppJson,
} from '../../../../../src/abilities/project/discovery/manifests';

describe('loadAppJson', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'declgen-appjson-test-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function writeAppJson(content: string): string {
    const appScope = path.join(tempDir, APP_SCOPE_DIR);
    fs.mkdirSync(appScope, { recursive: true });
    const filePath = path.join(appScope, APP_JSON_FILE);
    fs.writeFileSync(filePath, content, 'utf-8');
    return filePath;
  }

  /** Awaits the load, asserts it rejected with the plain internal load error, and returns the error. */
  async function expectAppJsonError(action: () => Promise<unknown>): Promise<AppJsonLoadError> {
    try {
      await action();
    } catch (err) {
      expect(err).toBeInstanceOf(AppJsonLoadError);
      expect(err).toBeInstanceOf(Error);
      return err as AppJsonLoadError;
    }
    throw new Error('expected the action to reject');
  }

  it('loads the app-wide configuration', async () => {
    // Shape of AppScope/app.json5 in the sample projects.
    writeAppJson(
      [
        '{',
        '  "app": {',
        '    "bundleName": "com.example.app",',
        '    "vendor": "example",',
        '    "versionCode": 1000000,',
        '    "versionName": "1.0.0",',
        '    "icon": "$media:app_icon",',
        '    "label": "$string:app_name",',
        '  },',
        '}',
      ].join('\n'),
    );

    const appJson = await loadAppJson(tempDir);

    expect(appJson.app?.bundleName).toBe('com.example.app');
    expect(appJson.app?.vendor).toBe('example');
    expect(appJson.app?.versionCode).toBe(1000000);
    expect(appJson.app?.versionName).toBe('1.0.0');
    expect(appJson.app?.icon).toBe('$media:app_icon');
    expect(appJson.app?.label).toBe('$string:app_name');
  });

  it('rejects with a plain load error when AppScope/app.json5 is missing', async () => {
    const missing = path.join(tempDir, APP_SCOPE_DIR, APP_JSON_FILE);

    const err = await expectAppJsonError(() => loadAppJson(tempDir));

    expect(err.message).toContain(missing);
    expect(err.filePath).toBe(missing);
  });
});
