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

import * as common from '@interop-toolkits/common';

import type { SourceFile, TargetInfo } from '../../../../../src/abilities/project/model/projectMetadata';
import {
  aggregateModuleLanguage,
  discoverExternalSources,
  discoverInProjectSources,
} from '../../../../../src/abilities/project/discovery/sources';

const LANGUAGE = common.fileUtils.Language;

describe('source discovery', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'declgen-sources-test-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function write(filePath: string, content = ''): string {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content, 'utf-8');
    return filePath;
  }

  function targetTable(): readonly TargetInfo[] {
    return [
      { name: 'default', sourceRoots: ['src/main'], isTest: false },
      { name: 'vip', sourceRoots: ['src/vip', 'src/main'], isTest: false },
      { name: 'ohosTest', sourceRoots: ['src/ohosTest'], isTest: true },
    ];
  }

  function fileOf(files: readonly SourceFile[], root: string, relativePath: string): SourceFile | undefined {
    return files.find((file) => file.path === path.join(root, relativePath));
  }

  describe('discoverInProjectSources', () => {
    it('collects files by suffix and attributes them to the targets whose roots contain them', async () => {
      write(path.join(tempDir, 'src', 'main', 'ets', 'a.ets'));
      write(path.join(tempDir, 'src', 'main', 'ets', 'b.ats'));
      write(path.join(tempDir, 'src', 'main', 'ets', 'c.d.ets'));
      write(path.join(tempDir, 'src', 'main', 'ets', 'd.d.ts'));
      write(path.join(tempDir, 'src', 'main', 'ets', 'ignored.js'));
      write(path.join(tempDir, 'src', 'main', '.hidden', 'h.ets'));
      write(path.join(tempDir, 'src', 'vip', 'v.ets'));
      write(path.join(tempDir, 'src', 'ohosTest', 't.ets'));

      const { files } = await discoverInProjectSources(tempDir, targetTable(), undefined);

      expect(files.map((file) => path.relative(tempDir, file.path))).toEqual([
        'src/main/ets/a.ets',
        'src/main/ets/b.ats',
        'src/main/ets/c.d.ets',
        'src/main/ets/d.d.ts',
        'src/ohosTest/t.ets',
        'src/vip/v.ets',
      ]);
      expect(fileOf(files, tempDir, 'src/main/ets/a.ets')).toMatchObject({
        language: LANGUAGE.DYNAMIC,
        targets: ['default', 'vip'],
        isEntry: false,
      });
      expect(fileOf(files, tempDir, 'src/main/ets/b.ats')?.language).toBe(LANGUAGE.STATIC);
      expect(fileOf(files, tempDir, 'src/main/ets/c.d.ets')?.language).toBe(LANGUAGE.DYNAMIC);
      expect(fileOf(files, tempDir, 'src/main/ets/d.d.ts')?.language).toBe(LANGUAGE.DYNAMIC);
      expect(fileOf(files, tempDir, 'src/vip/v.ets')?.targets).toEqual(['vip']);
      expect(fileOf(files, tempDir, 'src/ohosTest/t.ets')?.targets).toEqual(['ohosTest']);
    });

    it('classifies a leading static directive only in .ets files as static', async () => {
      write(path.join(tempDir, 'src', 'main', 'ets', 'static.ets'), "'use static'\n");
      write(path.join(tempDir, 'src', 'main', 'ets', 'static.ts'), "'use static'\n");
      write(path.join(tempDir, 'src', 'main', 'ets', 'quoted.ets'), '"use static";\n');
      write(path.join(tempDir, 'src', 'main', 'ets', 'commented.ets'), "// comment\n'use static'\n");
      write(path.join(tempDir, 'src', 'main', 'ets', 'not-first.ets'), '"one";\n"use static";\n');

      const { files } = await discoverInProjectSources(tempDir, targetTable(), undefined);

      expect(fileOf(files, tempDir, 'src/main/ets/static.ets')?.language).toBe(LANGUAGE.STATIC);
      expect(fileOf(files, tempDir, 'src/main/ets/static.ts')?.language).toBe(LANGUAGE.DYNAMIC);
      expect(fileOf(files, tempDir, 'src/main/ets/quoted.ets')?.language).toBe(LANGUAGE.STATIC);
      expect(fileOf(files, tempDir, 'src/main/ets/commented.ets')?.language).toBe(LANGUAGE.STATIC);
      expect(fileOf(files, tempDir, 'src/main/ets/not-first.ets')?.language).toBe(LANGUAGE.DYNAMIC);
    });

    it('attributes targets when normalized paths differ from the host separator', async () => {
      write(path.join(tempDir, 'src', 'main', 'ets', 'a.ets'));
      write(path.join(tempDir, 'src', 'ohosTest', 't.ets'));
      const pathModule = jest.requireActual<typeof path>('node:path');
      const originalSeparator = pathModule.sep;
      Object.defineProperty(pathModule, 'sep', { value: '\\' });
      try {
        const { files } = await discoverInProjectSources(tempDir, targetTable(), undefined);

        expect(fileOf(files, tempDir, 'src/main/ets/a.ets')?.targets).toEqual(['default', 'vip']);
        expect(fileOf(files, tempDir, 'src/ohosTest/t.ets')?.targets).toEqual(['ohosTest']);
      } finally {
        Object.defineProperty(pathModule, 'sep', { value: originalSeparator });
      }
    });

    it('collects module-root named files only for non-test targets', async () => {
      write(path.join(tempDir, 'Index.ets'));
      write(path.join(tempDir, 'BuildProfile.ets'));
      write(path.join(tempDir, 'Index.ats'));

      const { files } = await discoverInProjectSources(tempDir, targetTable(), 'Index.ets');

      expect(fileOf(files, tempDir, 'Index.ets')).toMatchObject({
        language: LANGUAGE.DYNAMIC,
        targets: ['default', 'vip'],
        isEntry: true,
      });
      expect(fileOf(files, tempDir, 'BuildProfile.ets')).toMatchObject({
        language: LANGUAGE.DYNAMIC,
        targets: ['default', 'vip'],
      });
      expect(fileOf(files, tempDir, 'Index.ats')).toMatchObject({
        language: LANGUAGE.STATIC,
        targets: ['default', 'vip'],
      });
    });

    it('marks the oh-package main as the entry, even outside the regular collection scope', async () => {
      write(path.join(tempDir, 'src', 'main', 'ets', 'a.ets'));
      write(path.join(tempDir, 'custom', 'extra.ets'));

      const discovered = await discoverInProjectSources(tempDir, targetTable(), 'custom/extra.ets');

      expect(discovered.entryFile).toBe(path.join(tempDir, 'custom', 'extra.ets'));
      expect(fileOf(discovered.files, tempDir, 'custom/extra.ets')).toMatchObject({
        targets: ['default', 'vip', 'ohosTest'],
        isEntry: true,
      });
    });

    it('records no entry when main is empty or points to a missing file', async () => {
      write(path.join(tempDir, 'src', 'main', 'a.ets'));

      expect((await discoverInProjectSources(tempDir, targetTable(), '')).entryFile).toBeUndefined();
      expect((await discoverInProjectSources(tempDir, targetTable(), undefined)).files.length).toBe(1);
      expect((await discoverInProjectSources(tempDir, targetTable(), 'missing.ets')).entryFile).toBeUndefined();
    });
  });

  describe('discoverExternalSources', () => {
    it('scans the whole package and attributes everything to the implicit default target', async () => {
      const packageRoot = path.join(tempDir, 'oh_modules', 'libfoo');
      write(path.join(packageRoot, 'Index.ets'));
      write(path.join(packageRoot, 'src', 'main', 'ets', 'a.ats'));
      write(path.join(packageRoot, 'src', 'main', 'ets', 'skipped.js'));
      write(path.join(packageRoot, '.git', 'hidden.ets'));

      const { files, entryFile } = await discoverExternalSources(packageRoot, 'Index.ets');

      expect(files.map((file) => path.relative(packageRoot, file.path))).toEqual(['Index.ets', 'src/main/ets/a.ats']);
      expect(files.every((file) => file.targets.length === 1 && file.targets[0] === 'default')).toBe(true);
      expect(fileOf(files, packageRoot, 'Index.ets')?.isEntry).toBe(true);
      expect(fileOf(files, packageRoot, 'src/main/ets/a.ats')?.language).toBe(LANGUAGE.STATIC);
      expect(entryFile).toBe(path.join(packageRoot, 'Index.ets'));
    });
  });

  describe('aggregateModuleLanguage', () => {
    function file(language: common.fileUtils.Language): SourceFile {
      return { path: `/${language}/f.ets`, language, targets: [], isEntry: false };
    }

    it('aggregates all-static, all-dynamic, mixed and empty', () => {
      expect(aggregateModuleLanguage([file(LANGUAGE.STATIC)])).toBe(LANGUAGE.STATIC);
      expect(aggregateModuleLanguage([file(LANGUAGE.STATIC), file(LANGUAGE.STATIC)])).toBe(LANGUAGE.STATIC);
      expect(aggregateModuleLanguage([file(LANGUAGE.DYNAMIC)])).toBe(LANGUAGE.DYNAMIC);
      expect(aggregateModuleLanguage([file(LANGUAGE.STATIC), file(LANGUAGE.DYNAMIC)])).toBe(LANGUAGE.HYBRID);
      expect(aggregateModuleLanguage([])).toBe(LANGUAGE.DYNAMIC); // no sources → dynamic (model default)
    });
  });
});
