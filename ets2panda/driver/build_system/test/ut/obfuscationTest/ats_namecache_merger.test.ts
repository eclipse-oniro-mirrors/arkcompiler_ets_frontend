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

import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BuildConfig, OHOS_MODULE_TYPE } from '../../../src/types';
import { Logger } from '../../../src/logger';
import { initDeclFileNameCacheConfig, JsonMerger } from '../../../src/obfuscation/obfuscation_namecache_merger';

jest.mock('../../../src/logger', () => {
    const logger = { printDebug: jest.fn(), printError: jest.fn() };
    return { Logger: { getInstance: () => logger }, LogDataFactory: { newInstance: jest.fn() } };
});

describe('ATS declaration name cache', () => {
    let root: string;
    let cacheDir: string;
    let config: BuildConfig;

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'ats-namecache-'));
        cacheDir = path.join(root, 'cache', 'namecache');
        fs.mkdirSync(cacheDir, { recursive: true });
        const target = path.join(cacheDir, '_$AllNameCache.json');
        config = {
            moduleType: OHOS_MODULE_TYPE.HAR,
            bytecodeObfuscationConfig: {
                obfAbcPath: path.join(root, 'cache', 'obf', 'modules.abc'),
                obfuscationRules: { disableObfuscation: false, applyNameCacheDecl: target }
            }
        } as BuildConfig;
        fs.writeFileSync(path.join(cacheDir, 'pkg.Foo.json'), JSON.stringify({ removedExport: 'a' }));
        fs.writeFileSync(path.join(cacheDir, 'pkg.OtherFoo.json'), JSON.stringify({ survivingExport: 'b' }));
        fs.writeFileSync(target, JSON.stringify({ removedExport: 'a', survivingExport: 'b' }));
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    for (const suffix of ['.ats', '.d.ats', '.ets', '.d.ets']) {
        it(`does not merge removed exports back after recompiling Foo${suffix}`, () => {
            config.compileFiles = [path.join(root, 'Foo' + suffix)];
            initDeclFileNameCacheConfig(config);
            assert.strictEqual(fs.existsSync(path.join(cacheDir, 'pkg.Foo.json')), false);
            assert.strictEqual(fs.existsSync(path.join(cacheDir, 'pkg.OtherFoo.json')), true);
            // No new Foo cache is emitted when the source no longer exports any names.
            new JsonMerger(config, Logger.getInstance()).mergeJsonFiles();
            const merged = JSON.parse(fs.readFileSync(path.join(cacheDir, '_$AllNameCache.json'), 'utf8'));
            assert.deepStrictEqual(merged, { survivingExport: 'b' });
        });
    }

    it('leaves caches alone when no files are recompiled', () => {
        config.compileFiles = [];
        initDeclFileNameCacheConfig(config);
        assert.strictEqual(fs.existsSync(path.join(cacheDir, 'pkg.Foo.json')), true);
    });

    it('does not treat an unsupported suffix as an ATS source', () => {
        config.compileFiles = [path.join(root, 'Foo.ats.bak')];
        initDeclFileNameCacheConfig(config);
        assert.strictEqual(fs.existsSync(path.join(cacheDir, 'pkg.Foo.json')), true);
    });
});
