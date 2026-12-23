/*
 * Copyright (c) 2026 Huawei Device Co., Ltd.
 * Licensed under the Apache License, Version 2.0 (the 'License');
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an 'AS IS' BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BaseMode } from '../../../src/build/base_mode';
import { OHOS_MODULE_TYPE } from '../../../src/types';
import { shouldBeUpdated } from '../../../src/util/utils';

// Unlike base_mode.test.ts this suite deliberately does NOT mock 'fs':
// clearDeclOutputDir's real deletion semantics (recursive wipe, force on
// missing dir) are the behavior under test. Importing BaseMode is safe
// without mocks because init_koala_modules only require()s the native
// bindings lazily inside initKoalaModules().

let tmpRoot: string;
let declOutDir: string;

beforeAll(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'declOutputWipe-'));
    declOutDir = path.join(tmpRoot, 'etsFortgz');
});

afterAll(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
});

function callClearDeclOutputDir(buildConfig: Record<string, unknown>): void {
    const ctx: any = { buildConfig };
    (BaseMode.prototype as any).clearDeclOutputDir.call(ctx);
}

// --- clearDeclOutputDir: real filesystem semantics --------------------------------
describe('clearDeclOutputDir (real filesystem)', () => {
    afterEach(() => {
        fs.rmSync(declOutDir, { recursive: true, force: true });
    });

    test('deletes the decl output directory together with nested contents', () => {
        // simulate a populated etsFortgz: nested dirs, decl and non-decl files
        const nestedDecl = path.join(declOutDir, 'src', 'components', 'test2.d.ets');
        const rootDecl = path.join(declOutDir, 'Index.d.ets');
        fs.mkdirSync(path.dirname(nestedDecl), { recursive: true });
        fs.writeFileSync(nestedDecl, 'export {}', 'utf-8');
        fs.writeFileSync(rootDecl, 'export {}', 'utf-8');

        callClearDeclOutputDir({
            declgenV2OutPath: declOutDir,
            moduleType: OHOS_MODULE_TYPE.HAR
        });

        expect(fs.existsSync(declOutDir)).toBe(false);
        expect(fs.existsSync(nestedDecl)).toBe(false);
        expect(fs.existsSync(rootDecl)).toBe(false);
    });

    test('does not throw when the decl output directory does not exist', () => {
        // first build / externally cleaned dir: force:true must swallow ENOENT
        expect(() => {
            callClearDeclOutputDir({
                declgenV2OutPath: path.join(tmpRoot, 'missing'),
                moduleType: OHOS_MODULE_TYPE.HAR
            });
        }).not.toThrow();
    });

    test('leaves sibling directories outside the decl output untouched', () => {
        const sibling = path.join(tmpRoot, 'loader_out');
        fs.mkdirSync(sibling, { recursive: true });
        fs.writeFileSync(path.join(sibling, 'modules.abc'), 'abc', 'utf-8');

        callClearDeclOutputDir({
            declgenV2OutPath: declOutDir,
            moduleType: OHOS_MODULE_TYPE.HAR
        });

        expect(fs.existsSync(path.join(sibling, 'modules.abc'))).toBe(true);
    });
});

// --- shouldBeUpdated: the full-regeneration basis of the wipe ---------------------
// The wipe relies on this invariant: after etsFortgz is wiped, every decl target
// is missing, shouldBeUpdated returns true, and checkClusterFilesChanged sets the
// DECL job bit for every source (full regeneration). If this behavior regresses,
// the wipe silently turns into decl loss.
describe('shouldBeUpdated (full-regeneration basis of the wipe)', () => {
    let sourceFile: string;
    let targetFile: string;

    beforeEach(() => {
        sourceFile = path.join(tmpRoot, 'Source.ets');
        targetFile = path.join(tmpRoot, 'Source.d.ets');
        fs.writeFileSync(sourceFile, 'export {}', 'utf-8');
        fs.writeFileSync(targetFile, 'export {}', 'utf-8');
    });

    afterEach(() => {
        fs.rmSync(sourceFile, { force: true });
        fs.rmSync(targetFile, { force: true });
    });

    test('returns true when the target decl is missing (wiped dir schedules DECL job)', () => {
        fs.rmSync(targetFile, { force: true });

        expect(shouldBeUpdated(sourceFile, targetFile)).toBe(true);
    });

    test('returns false when the target is newer than the source', () => {
        // source: 2020-01-01, target: 2021-01-01 -> fresh, no update needed
        fs.utimesSync(sourceFile, new Date('2020-01-01'), new Date('2020-01-01'));
        fs.utimesSync(targetFile, new Date('2021-01-01'), new Date('2021-01-01'));

        expect(shouldBeUpdated(sourceFile, targetFile)).toBe(false);
    });

    test('returns true when the target is older than the source', () => {
        fs.utimesSync(sourceFile, new Date('2021-01-01'), new Date('2021-01-01'));
        fs.utimesSync(targetFile, new Date('2020-01-01'), new Date('2020-01-01'));

        expect(shouldBeUpdated(sourceFile, targetFile)).toBe(true);
    });
});
