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

import * as cacheManagement from '../../../src/abilities/cache-management';
import { runCleanWorkflow } from '../../../src/workflows/clean';
import * as artifactManagement from '../../../src/abilities/artifact-management';

describe('runCleanWorkflow', () => {
  it('keeps declarations and unrelated build files when cleaning project cache without the CLI', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'declgen-clean-'));
    try {
      const cache = await runCleanWorkflow(root, true);
      expect(await fs.readdir(root)).toEqual([]);
      const output = path.join(artifactManagement.declarationRoot(root, '@scope/entry'), 'Main.d.ats');
      artifactManagement.writeDeclaration(output, 'declaration');
      await fs.mkdir(cache, { recursive: true });
      const sibling = path.join(root, 'build', 'keep');
      await fs.writeFile(sibling, 'other');
      await cacheManagement.withCacheWriteLock(cache, async () => {
        await expect(runCleanWorkflow(root, false)).rejects.toThrow('cache is locked');
        expect((await fs.stat(cache)).isDirectory()).toBe(true);
      });
      await runCleanWorkflow(root, false);
      await expect(fs.stat(cache)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(await fs.readFile(output, 'utf8')).toBe('declaration');
      expect(await fs.readFile(sibling, 'utf8')).toBe('other');
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
