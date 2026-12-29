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
import path from 'node:path';
import { hasDirectivePrologue } from './directivePrologue';

export enum Language {
  STATIC = '1.2',
  DYNAMIC = '1.1',
  HYBRID = 'hybrid',
}

export const TSBUILDINFO_EXT = '.tsbuildinfo';

export const INTERNAL_PREFIX = '?internal';

export enum Extension {
  ETS = '.ets',
  ATS = '.ats',
  DETS = '.d.ets',
  DATS = '.d.ats',
  TS = '.ts',
  DTS = '.d.ts',
  JS = '.js',
}

/** Normalize an input path to an absolute path using forward slashes. */
export function normalizePath(fileName: string): string {
  if (fileName.startsWith(INTERNAL_PREFIX)) {
    return fileName;
  }
  return path.resolve(fileName).replace(/\\/g, '/');
}

/** Convert all path separators to the current operating system separator. */
export function toPlatformPath(fileName: string): string {
  return fileName.replace(/[\\/]/g, path.sep);
}

/** Only .ats and .ets files with a leading 'use static' directive are static. */
export async function getLanguage(
  filePath: string,
  readFile: (filePath: string) => Promise<string> = async (filePath): Promise<string> => fs.readFile(filePath, 'utf8'),
): Promise<Language> {
  if (filePath.endsWith(Extension.ATS)) {
    return Language.STATIC;
  }
  if (filePath.endsWith(Extension.JS) || filePath.endsWith(Extension.TS)) {
    return Language.DYNAMIC;
  }
  return getLanguageFromSourceCode(await readFile(filePath));
}

/** Get language from the first directive of the source code prologue. */
export function getLanguageFromSourceCode(sourceCode: string): Language {
  if (
    hasDirectivePrologue(sourceCode, 'use static', {
      parseShebang: false,
      firstDirectiveOnly: true,
    })
  ) {
    return Language.STATIC;
  }
  return Language.DYNAMIC;
}
