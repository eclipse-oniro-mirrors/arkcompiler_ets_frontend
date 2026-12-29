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

import * as path from 'node:path';

import * as cacheManagement from '../../../../src/abilities/cache-management';

describe('cache layout', () => {
  it('creates isolated product, target and tool cache paths', () => {
    const product = cacheManagement.createCacheLayout('/cache', 'release');
    const phone = product.target('phone');
    const tablet = product.target('tablet');

    expect(product.root).toBe(path.join('/cache', 'release'));
    expect(phone.root).toBe(path.join('/cache', 'release', 'phone'));
    expect(phone.depAnalyzer).toBe(path.join(phone.root, 'depAnalyzer'));
    expect(phone.staticDeclgen).toBe(path.join(phone.root, 'staticDeclgen'));
    expect(phone.dynamicDeclgen).toBe(path.join(phone.root, 'dynamicDeclgen'));
    expect(tablet.dynamicDeclgen).not.toBe(phone.dynamicDeclgen);
  });

  it('defaults to the default product and rejects unsafe path segments', () => {
    expect(cacheManagement.createCacheLayout('/cache').root).toBe(path.join('/cache', 'default'));
    expect(() => cacheManagement.createCacheLayout('/cache', '../escape')).toThrow('productName');
    expect(() => cacheManagement.createCacheLayout('/cache').target('phone/tablet')).toThrow('targetName');
    expect(() => cacheManagement.createCacheLayout('/cache').target('')).toThrow('targetName');
    const layout = cacheManagement.createCacheLayout('/cache').target('default');
    expect(() => layout.resolve('dynamicDeclgen', '..', 'outside.json')).toThrow('below');
  });
});
