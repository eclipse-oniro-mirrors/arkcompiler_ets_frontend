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

import { promises as fs } from 'node:fs';
import * as path from 'node:path';

type FilePredicate = (filePath: string) => boolean | Promise<boolean>;

const FILE_TREE_CONCURRENCY = 16;

export async function collectFiles(rootPath: string, accepts: FilePredicate): Promise<readonly string[]> {
  const candidates = directoryFiles(rootPath);
  const files: (string | undefined)[] = [];

  // All workers share one depth-first iterator. Reserve each result's position before awaiting the predicate.
  async function collect(): Promise<void> {
    for await (const filePath of candidates) {
      const index = files.push(undefined) - 1;
      if (await accepts(filePath)) {
        files[index] = filePath;
      }
    }
  }

  await Promise.all(Array.from({ length: FILE_TREE_CONCURRENCY }, collect));
  return files.filter((filePath) => filePath !== undefined);
}

export async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function* directoryFiles(directoryPath: string): AsyncGenerator<string> {
  const entries = await fs.readdir(directoryPath, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = path.join(directoryPath, entry.name);
    const stat = entry.isSymbolicLink() ? await fs.stat(entryPath) : entry;
    if (stat.isDirectory()) {
      yield* directoryFiles(entryPath);
    } else if (stat.isFile()) {
      yield entryPath;
    }
  }
}
