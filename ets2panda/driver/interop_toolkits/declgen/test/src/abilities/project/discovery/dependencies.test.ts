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

import { buildDependencyGraph } from '../../../../../src/abilities/project/discovery/dependencies';
import type { ResolvedDeclaration } from '../../../../../src/abilities/project/discovery/externalModules';

describe('buildDependencyGraph', () => {
  it('merges the vocabularies of a dependency declared in both vocabularies into one edge', () => {
    const graph = buildDependencyGraph([
      {
        from: '@app/entry',
        name: 'libfoo',
        vocabulary: 'dependencies',
        target: { kind: 'external', packageName: 'libfoo' },
      },
      {
        from: '@app/entry',
        name: 'libfoo',
        vocabulary: 'dynamicDependencies',
        target: { kind: 'external', packageName: 'libfoo' },
      },
    ]);

    expect(graph.edges).toEqual([
      { from: '@app/entry', to: 'libfoo', vocabularies: ['dependencies', 'dynamicDependencies'] },
    ]);
    expect(graph.sdkNamespaces.size).toBe(0);
  });

  it('keeps one edge per module pair, in-project and external alike', () => {
    const graph = buildDependencyGraph([
      {
        from: '@app/entry',
        name: 'shared',
        vocabulary: 'dependencies',
        target: { kind: 'project', packageName: 'shared' },
      },
      {
        from: 'libfoo',
        name: 'shared',
        vocabulary: 'dynamicDependencies',
        target: { kind: 'project', packageName: 'shared' },
      },
    ]);

    expect(graph.edges).toEqual([
      { from: '@app/entry', to: 'shared', vocabularies: ['dependencies'] },
      { from: 'libfoo', to: 'shared', vocabularies: ['dynamicDependencies'] },
    ]);
  });

  it('groups SDK namespace leaves per module without building edges', () => {
    const graph = buildDependencyGraph([
      { from: '@app/entry', name: '@ohos.worker', vocabulary: 'dependencies', target: { kind: 'sdk' } },
      { from: 'libfoo', name: '@kit.ArkUI', vocabulary: 'dynamicDependencies', target: { kind: 'sdk' } },
      { from: 'libfoo', name: '@ohos.worker', vocabulary: 'dependencies', target: { kind: 'sdk' } },
    ] satisfies readonly ResolvedDeclaration[]);

    expect(graph.edges).toEqual([]);
    expect(graph.sdkNamespaces.get('@app/entry')).toEqual(new Set(['@ohos.worker']));
    expect(graph.sdkNamespaces.get('libfoo')).toEqual(new Set(['@kit.ArkUI', '@ohos.worker']));
  });
});
