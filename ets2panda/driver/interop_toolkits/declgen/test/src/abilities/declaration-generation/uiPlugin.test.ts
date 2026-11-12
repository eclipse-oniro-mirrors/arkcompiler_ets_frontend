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
import { loadUiPlugin } from '../../../../src/abilities/declaration-generation/uiPlugin';

describe('loadUiPlugin', () => {
  it('loads the transformer registered by SDK selection', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'declgen-ui-plugin-'));
    const script = path.join(root, 'process_interop_ui.js');
    fs.writeFileSync(script, 'exports.HandleUIImports = class {};\n');

    try {
      const plugins = loadUiPlugin({ 'ArkUI-Interop': script });
      expect(plugins).toHaveLength(1);
      expect(plugins[0]?.name).toBe('ui-imports');
      expect(plugins[0]?.stages()).toEqual([
        expect.objectContaining({ id: 'com.ui-imports', anchor: 'after-declaration' }),
      ]);
      expect(loadUiPlugin({})).toEqual([]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
