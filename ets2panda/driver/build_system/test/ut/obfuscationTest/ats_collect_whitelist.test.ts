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
import { BuildConfig } from '../../../src/types';
import {
    collectSdkApiWhitelist,
    getDefaultKeepFileNameWhitelist
} from '../../../src/obfuscation/obfuscation_collect_whitelist';

jest.mock('../../../src/logger', () => ({
    Logger: { getInstance: () => ({ printWarn: jest.fn() }) }
}));

describe('ATS obfuscation keep rules', () => {
    let root: string;

    function write(relativePath: string, content = ''): string {
        const file = path.join(root, relativePath);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content);
        return file;
    }

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'ats-obfuscation-'));
    });

    afterEach(() => {
        fs.rmSync(root, { recursive: true, force: true });
    });

    for (const suffix of ['.ats', '.ets', '.ts']) {
        for (const explicit of [true, false]) {
            it(`keeps ability and page names for ${explicit ? 'explicit' : 'implicit'} ${suffix} paths`, () => {
                write('entry/src/main/ets/Entry' + suffix);
                write('entry/src/main/ets/pages/Index' + suffix);
                const configuredSuffix = explicit ? suffix : '';
                const moduleJson = write('entry/module.json', JSON.stringify({ module: {
                    name: 'entry',
                    abilities: [{ srcEntry: 'src/main/ets/Entry' + configuredSuffix }],
                    pages: '$profile:main_pages'
                } }));
                write('profile/main_pages.json', JSON.stringify({
                    src: ['src/main/ets/pages/Index' + configuredSuffix]
                }));
                const config = {
                    projectRootPath: root,
                    aceModuleRoot: path.join(root, 'entry'),
                    aceModuleJsonPath: moduleJson,
                    aceProfilePath: path.join(root, 'profile')
                } as BuildConfig;

                assert.deepStrictEqual(getDefaultKeepFileNameWhitelist(config).sort(), [
                    'entry/src/main/ets/Entry', 'entry/src/main/ets/pages/Index'
                ]);
            });
        }
    }

    it('collects ATS declarations recursively and keeps their API names without declaration suffixes', () => {
        write('sdk/@ohos.demo.d.ats');
        write('sdk/nested/Legacy.d.ets');
        write('sdk/Types.d.ts');
        write('sdk/Implementation.ats');
        write('sdk/Ignore.d.ats.bak');
        const rules = collectSdkApiWhitelist(path.join(root, 'sdk')).split('\n').sort();
        assert.deepStrictEqual(rules, [
            'class *ohos.demo.* {*;}', 'class ** extends *ohos.demo.* {*;}',
            'class nested.Legacy.* {*;}', 'class ** extends nested.Legacy.* {*;}',
            'class Types.* {*;}', 'class ** extends Types.* {*;}'
        ].sort());
    });

    it('does not reserve an ATS entry that does not exist', () => {
        const moduleJson = write('entry/module.json', JSON.stringify({ module: {
            name: 'entry', abilities: [{ srcEntry: 'Missing.ats' }]
        } }));
        const config = {
            projectRootPath: root, aceModuleRoot: path.join(root, 'entry'), aceModuleJsonPath: moduleJson
        } as BuildConfig;
        assert.deepStrictEqual(getDefaultKeepFileNameWhitelist(config), []);
    });
});
