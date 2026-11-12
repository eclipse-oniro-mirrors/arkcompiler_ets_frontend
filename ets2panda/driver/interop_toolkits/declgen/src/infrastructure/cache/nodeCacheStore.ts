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
import { writeFileAtomic } from '../filesystem/atomicWriter';
import type { CacheStore } from './cacheStore';

/** Node file-system implementation of the cache storage contract. */
export class NodeCacheStore implements CacheStore {
  public async read(filePath: string): Promise<string | undefined> {
    try {
      return await fs.readFile(filePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return undefined;
      }
      throw error;
    }
  }

  public readonly writeAtomic = writeFileAtomic;

  public async ensureDir(directory: string): Promise<void> {
    await fs.mkdir(directory, { recursive: true });
  }

  public async removeDir(directory: string): Promise<void> {
    await fs.rm(directory, { recursive: true, force: true });
  }
}
