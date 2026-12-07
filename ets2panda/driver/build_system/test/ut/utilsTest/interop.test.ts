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

import * as fs from 'fs';
import * as path from 'path';
import { getInteropFilePathByApi } from '../../../src/util/utils';

jest.mock('fs', () => ({
    ...jest.requireActual('fs'),
    existsSync: jest.fn()
}));

describe('getInteropFilePathByApi', () => {
    beforeEach(() => {
        (fs.existsSync as jest.Mock).mockReset();
    });

    test('should fall back to .d.ats when .d.ets does not exist', () => {
        (fs.existsSync as jest.Mock).mockImplementation((filePath: string) => {
            return filePath === path.resolve('/sdk/path1', '@ohos.test.d.ats');
        });

        const result = getInteropFilePathByApi('@ohos.test', new Set(['/sdk/path1', '/sdk/path2']));

        expect(result).toBe(path.resolve('/sdk/path1', '@ohos.test.d.ats'));
        expect(fs.existsSync).toHaveBeenCalledTimes(2);
        expect(fs.existsSync).toHaveBeenNthCalledWith(1, path.resolve('/sdk/path1', '@ohos.test.d.ets'));
        expect(fs.existsSync).toHaveBeenNthCalledWith(2, path.resolve('/sdk/path1', '@ohos.test.d.ats'));
    });
});
