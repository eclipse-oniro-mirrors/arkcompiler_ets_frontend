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

import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { NodeCacheStore } from '../../../../src/infrastructure/cache';
import * as cacheManagement from '../../../../src/abilities/cache-management';

describe('NodeCacheStore', () => {
  it('reads missing files and atomically writes cache content below a tool root', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'declgen-cache-store-'));
    try {
      const store = new NodeCacheStore();
      const layout = cacheManagement.createCacheLayout(tempDir, 'default').target('default');
      const filePath = layout.resolve('dynamicDeclgen', 'nested', 'cache.json');

      await expect(store.read(filePath)).resolves.toBeUndefined();
      await store.writeAtomic(filePath, '{"cached":true}\n');
      await expect(store.read(filePath)).resolves.toBe('{"cached":true}\n');
      expect((await fs.readdir(path.dirname(filePath))).filter((name) => name.endsWith('.tmp'))).toHaveLength(0);
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});
