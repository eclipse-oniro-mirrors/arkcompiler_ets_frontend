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

import { statSync } from 'node:fs';
import * as path from 'node:path';

import { NodeCacheStore } from '../../infrastructure/cache';
import { withFileLock } from '../../infrastructure/filesystem/fileLock';
import { resolveCacheLocation } from './cacheLayout';

/** All products share interop-gen. Keep the project lock outside the directory removed by clean. */
export async function withCacheWriteLock(cachePath: string, run: () => Promise<void>): Promise<void> {
  const lockPath = `${cachePath}.lock`;
  await new NodeCacheStore().ensureDir(path.dirname(cachePath));
  await withFileLock(
    lockPath,
    `Declgen cache is locked: ${lockPath}. Check the recorded PID before removing a stale lock.`,
    run,
  );
}

export async function removeProjectCache(projectRoot: string): Promise<void> {
  const cache = resolveCacheLocation(projectRoot);
  if (statSync(path.dirname(cache), { throwIfNoEntry: false })) {
    await withCacheWriteLock(cache, () => new NodeCacheStore().removeDir(cache));
  }
}
