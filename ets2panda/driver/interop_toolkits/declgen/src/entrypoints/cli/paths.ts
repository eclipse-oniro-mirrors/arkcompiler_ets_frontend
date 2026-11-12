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
import * as path from 'node:path';

export const PROJECT_FILE = 'build-profile.json5';
export const DETS_EXTENSION = '.d.ets';

/** True when `directory` is an ArkTS project root. */
export function isProjectRoot(directory: string): boolean {
  try {
    return fs.statSync(path.join(directory, PROJECT_FILE)).isFile();
  } catch {
    return false;
  }
}

export function isFile(target: string): boolean {
  try {
    return fs.statSync(target).isFile();
  } catch {
    return false;
  }
}

/** Resolve a command-line path against the working directory. */
export function resolveFrom(cwd: string, target: string): string {
  return path.resolve(cwd, target);
}

/** Relative to `cwd` when inside it, absolute otherwise. Safe on all platforms. */
export function displayPath(target: string, cwd: string): string {
  const relative = path.relative(cwd, target);
  if (relative === '') {
    return '.';
  }
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    return target;
  }
  return relative;
}

/** Key used for path comparison; case-insensitive on Windows. */
export function comparisonKey(target: string): string {
  const normalized = path.normalize(path.resolve(target));
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

export function endsWithSeparator(target: string): boolean {
  return target.endsWith('/') || target.endsWith('\\');
}

/**
 * Map a source file to its declaration file name, mirroring the naming used by
 * the existing directory mode: `.ets`/`.ts`/`.d.ts` become `.d.ets`.
 */
export function toDetsFileName(file: string): string {
  const lower = file.toLowerCase();
  if (lower.endsWith(DETS_EXTENSION)) {
    return file;
  }
  if (lower.endsWith('.d.ts')) {
    return `${file.slice(0, -'.d.ts'.length)}${DETS_EXTENSION}`;
  }
  if (lower.endsWith('.ets')) {
    return `${file.slice(0, -'.ets'.length)}${DETS_EXTENSION}`;
  }
  if (lower.endsWith('.ts')) {
    return `${file.slice(0, -'.ts'.length)}${DETS_EXTENSION}`;
  }
  return `${file}${DETS_EXTENSION}`;
}

/** Deepest directory containing every input file. */
export function commonSourceDir(inputs: readonly string[]): string {
  if (inputs.length === 0) {
    return process.cwd();
  }
  const directories = inputs.map((input) => path.dirname(path.resolve(input)));
  let common = directories[0];
  for (const directory of directories.slice(1)) {
    while (common !== directory && !isInside(directory, common)) {
      const parent = path.dirname(common);
      if (parent === common) {
        break;
      }
      common = parent;
    }
  }
  return common;
}

function isInside(child: string, parent: string): boolean {
  const relative = path.relative(parent, child);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}
