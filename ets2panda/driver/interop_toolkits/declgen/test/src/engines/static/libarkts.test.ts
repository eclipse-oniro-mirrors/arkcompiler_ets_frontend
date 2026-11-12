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

const USE_ES2PANDA_BINDINGS = 'INTEROP_TOOLKITS_DECLGEN_USE_ES2PANDA_BINDINGS';

describe('libarkts loader', () => {
  let originalUseBindings: string | undefined;

  beforeEach(() => {
    originalUseBindings = process.env[USE_ES2PANDA_BINDINGS];
  });

  afterEach(() => {
    if (originalUseBindings === undefined) {
      delete process.env[USE_ES2PANDA_BINDINGS];
    } else {
      process.env[USE_ES2PANDA_BINDINGS] = originalUseBindings;
    }
    jest.resetModules();
    jest.dontMock('@es2panda/bindings');
  });

  it('does not load es2panda bindings unless explicitly enabled', async () => {
    const bindingsFactory = jest.fn(() => {
      throw new Error('es2panda bindings must not be loaded');
    });
    jest.doMock('@es2panda/bindings', bindingsFactory, { virtual: true });
    delete process.env[USE_ES2PANDA_BINDINGS];

    await jest.isolateModulesAsync(async () => {
      const loader = await import('../../../../src/engines/static/libarkts');
      expect(() => loader.loadLibArkts('/unused')).toThrow('staticSdkPath is required');
    });

    expect(bindingsFactory).not.toHaveBeenCalled();
  });
});
