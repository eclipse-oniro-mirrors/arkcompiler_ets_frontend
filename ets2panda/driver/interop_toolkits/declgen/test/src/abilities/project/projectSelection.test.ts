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

import * as projectAbility from '../../../../src/abilities/project';
import { fileUtils } from '@interop-toolkits/common';
import type { BuildProfile } from '../../../../src/abilities/project/discovery/manifests';

function modelOf(buildProfile: BuildProfile): projectAbility.ProjectMetadata {
  return {
    projectRoot: '/project',
    app: {},
    buildProfile,
    modules: {
      all: [
        {
          name: 'entry',
          packageName: 'entry',
          origin: 'project',
          type: 'entry',
          language: fileUtils.Language.DYNAMIC,
          rootDir: '/project/entry',
          entryFile: undefined,
          version: undefined,
          targets: [
            { name: 'phone', sourceRoots: ['src/main'], isTest: false },
            { name: 'default', sourceRoots: ['src/main'], isTest: false },
          ],
        },
      ],
      byPackageName: new Map(),
    },
    dependencies: { edges: [], sdkNamespaces: new Map() },
    sources: new Map(),
  };
}

describe('project product/target selection', () => {
  const buildProfile: BuildProfile = {
    app: {
      products: [
        { name: 'default', arkTSVersion: '1.2' },
        { name: 'release', arkTSVersion: '1.2' },
      ],
    },
    modules: [
      {
        name: 'entry',
        srcPath: './entry',
        targets: [{ name: 'phone', applyToProducts: ['default'] }],
      },
    ],
  };
  const model = modelOf(buildProfile);

  it('rejects ambiguous project names before considering a package lookup', () => {
    const entry = model.modules.all[0];
    const other = { ...entry, packageName: 'second' };
    const modules = {
      all: [entry, other],
      byPackageName: new Map([
        ['entry', entry],
        ['second', other],
      ]),
    };
    expect(() => projectAbility.resolveModuleName('entry', { ...model, modules })).toThrow(
      'matches multiple project modules',
    );
    expect(projectAbility.resolveModuleName('second', { ...model, modules })).toBe(other);
  });

  it('accepts a target bound to the selected product', () => {
    expect(() => projectAbility.validateProjectSelection({ product: 'default', target: 'phone' }, model)).not.toThrow();
  });

  it('rejects a target that is not bound to the selected product', () => {
    expect(() => projectAbility.validateProjectSelection({ product: 'release', target: 'phone' }, model)).toThrow(
      "target 'phone' does not belong to product 'release'",
    );
  });

  it('treats omitted applyToProducts as all products', () => {
    const model = modelOf({
      ...buildProfile,
      modules: [{ name: 'entry', srcPath: './entry', targets: [{ name: 'phone' }] }],
    });
    expect(() => projectAbility.validateProjectSelection({ product: 'release', target: 'phone' }, model)).not.toThrow();
  });

  it('keeps the built-in default target available without an explicit binding', () => {
    expect(() =>
      projectAbility.validateProjectSelection({ product: 'release', target: 'default' }, model),
    ).not.toThrow();
  });

  it('does not apply product filtering when only target is selected', () => {
    expect(() => projectAbility.validateProjectSelection({ target: 'phone' }, model)).not.toThrow();
  });

  it('accepts an explicitly selected default with the implicit default product', () => {
    const model = modelOf({ modules: [{ name: 'entry', srcPath: './entry' }] });
    expect(() =>
      projectAbility.validateProjectSelection({ product: 'default', target: 'default' }, model),
    ).not.toThrow();
  });
});
