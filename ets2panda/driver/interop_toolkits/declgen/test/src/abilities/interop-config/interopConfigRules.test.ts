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

import * as common from '@interop-toolkits/common';

import {
  collectAdditions,
  createConfigContent,
} from '../../../../src/abilities/interop-config/domain/interopConfigRules';
import type * as projectAbility from '../../../../src/abilities/project';
import * as interopConfigAbility from '../../../../src/abilities/interop-config';
import * as path from 'node:path';

function module(packageName: string): projectAbility.ModuleMetadata {
  return {
    name: packageName,
    packageName,
    origin: 'project',
    type: 'entry',
    language: common.fileUtils.Language.STATIC,
    rootDir: `/project/${packageName}`,
    entryFile: undefined,
    version: undefined,
    targets: [],
  };
}

describe('interop configuration additions', () => {
  it('prepares configuration through the supplied store and propagates commit failures', async () => {
    const entry = { ...module('entry'), rootDir: __dirname };
    const model: projectAbility.ProjectMetadata = {
      projectRoot: __dirname,
      app: {},
      buildProfile: {},
      modules: { all: [entry], byPackageName: new Map([['entry', entry]]) },
      dependencies: { edges: [], sdkNamespaces: new Map() },
      sources: new Map(),
    };
    const failure = new Error('write failed');
    const store = { read: jest.fn().mockResolvedValue(undefined), writeAtomic: jest.fn().mockRejectedValue(failure) };
    const result = await interopConfigAbility.addInteropEntries(
      { projectDir: __dirname, files: [__filename] },
      __dirname,
      model,
      store,
    );
    const config = path.join(__dirname, 'interop-config.json5');
    expect(store.read).toHaveBeenCalledWith(config, 'entry');
    expect(store.writeAtomic).not.toHaveBeenCalled();
    await expect(result.commit()).rejects.toBe(failure);
    expect(store.writeAtomic).toHaveBeenCalledWith(config, expect.stringContaining(path.basename(__filename)));
  });

  it('deduplicates files and preserves whole-package selections', () => {
    const entry = module('entry');
    const dependency = module('library');
    const additions = collectAdditions(
      { interopEntries: { dynamic: ['existing.ets'], dependency: { package: ['library'] } } },
      entry,
      [
        { absolutePath: '/project/entry/existing.ets', configuredPath: 'existing.ets', owner: entry, kind: 'dynamic' },
        { absolutePath: '/project/entry/new.ets', configuredPath: 'new.ets', owner: entry, kind: 'static' },
        { absolutePath: '/project/entry/new.ets', configuredPath: 'new.ets', owner: entry, kind: 'static' },
        { absolutePath: '/project/library/a.ets', configuredPath: 'a.ets', owner: dependency, kind: 'dynamic' },
      ],
    );

    expect(additions.static).toEqual(['new.ets']);
    expect(additions.dependency).toBeUndefined();
  });
});

describe('new interop configuration', () => {
  it('creates a configuration with separate language lists and no version', () => {
    const content = createConfigContent({
      static: ['a.ets'],
      dependency: { source: { library: { dynamic: ['b.ets'] } } },
    });
    expect(JSON.parse(content)).toEqual({
      interopEntries: { static: ['a.ets'], dependency: { source: { library: { dynamic: ['b.ets'] } } } },
    });
  });
});
