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

import path from 'node:path';

import {
  getLanguage,
  getLanguageFromSourceCode,
  INTERNAL_PREFIX,
  Language,
  normalizePath,
  toPlatformPath,
} from '../../src/fileUtils';

describe('fileUtils', () => {
  it('normalizes file paths to absolute paths with forward slashes', () => {
    expect(normalizePath('src/Index.ets')).toBe(path.resolve('src/Index.ets').replace(/\\/g, '/'));
  });

  it('preserves internal virtual paths', () => {
    const internalPath = `${INTERNAL_PREFIX}/lib.es2021.d.ts`;

    expect(normalizePath(internalPath)).toBe(internalPath);
  });

  it('converts path separators to the platform separator', () => {
    expect(toPlatformPath('src\\feature/Index.ets')).toBe(['src', 'feature', 'Index.ets'].join(path.sep));
  });
});

describe('getLanguage', () => {
  it('returns STATIC for ATS files without reading their contents', async () => {
    const readFile = jest.fn(async (_filePath: string): Promise<string> => '"use strict";\n');

    await expect(getLanguage('source.ats', readFile)).resolves.toBe(Language.STATIC);
    expect(readFile).not.toHaveBeenCalled();
  });

  it('recognizes .ets files with a leading static directive', async () => {
    const readFile = jest.fn(async (_filePath: string): Promise<string> => "'use static'\n");

    await expect(getLanguage('source.ets', readFile)).resolves.toBe(Language.STATIC);
    expect(readFile).toHaveBeenCalledWith('source.ets');
  });

  it.each(['source.ts', 'source.js'])('does not classify %s as static from source contents', async (filePath) => {
    const readFile = jest.fn(async (_filePath: string): Promise<string> => "'use static'\n");

    await expect(getLanguage(filePath, readFile)).resolves.toBe(Language.DYNAMIC);
    expect(readFile).not.toHaveBeenCalled();
  });
});

describe('getLanguageFromSourceCode', () => {
  it('returns STATIC when use static is the first directive of the prologue', () => {
    expect(getLanguageFromSourceCode("'use static'\nlet x = 1;\n")).toBe(Language.STATIC);
    expect(getLanguageFromSourceCode('"use static";\nlet x = 1;\n')).toBe(Language.STATIC);
    expect(getLanguageFromSourceCode("// comment\n'use static';\n")).toBe(Language.STATIC);
  });

  it('returns DYNAMIC when use static is not the first directive', () => {
    expect(getLanguageFromSourceCode('"one";\n"use static";\n')).toBe(Language.DYNAMIC);
    expect(getLanguageFromSourceCode('"use static" + value;\n')).toBe(Language.DYNAMIC);
    expect(getLanguageFromSourceCode("'use strict';\n")).toBe(Language.DYNAMIC);
    expect(getLanguageFromSourceCode('let x = 1;\n')).toBe(Language.DYNAMIC);
    expect(getLanguageFromSourceCode('')).toBe(Language.DYNAMIC);
  });
});
