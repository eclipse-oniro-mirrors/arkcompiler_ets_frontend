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

import { buildTargetTable, DEFAULT_TARGET, TEST_TARGET } from '../../../../../src/abilities/project/discovery/targets';

describe('buildTargetTable', () => {
  it('falls back to the built-in default and ohosTest rows when no target is declared', () => {
    expect(buildTargetTable({})).toEqual([
      { name: DEFAULT_TARGET, sourceRoots: ['src/main'], isTest: false },
      { name: TEST_TARGET, sourceRoots: ['src/ohosTest'], isTest: true },
    ]);
  });

  it('keeps one row per declared target and does not duplicate the built-ins', () => {
    const table = buildTargetTable({
      targets: [{ name: 'default' }, { name: 'ohosTest' }, { name: 'vip', source: { sourceRoots: ['src/vip'] } }],
    });
    expect(table).toEqual([
      { name: 'default', sourceRoots: ['src/main'], isTest: false },
      { name: 'ohosTest', sourceRoots: ['src/ohosTest'], isTest: true },
      { name: 'vip', sourceRoots: ['src/vip', 'src/main'], isTest: false },
    ]);
  });

  it('fixes the ohosTest root to the convention root even when sourceRoots is configured', () => {
    const table = buildTargetTable({
      targets: [{ name: 'ohosTest', source: { sourceRoots: ['src/test-variant'] } }],
    });
    expect(table.find((target) => target.name === TEST_TARGET)).toEqual({
      name: TEST_TARGET,
      sourceRoots: ['src/ohosTest'],
      isTest: true,
    });
  });

  it('normalizes declared variant roots and appends the src/main fallback once', () => {
    const table = buildTargetTable({
      targets: [{ name: 'vip', source: { sourceRoots: ['./src/vip/', 'src/vip', 'src/main'] } }],
    });
    expect(table.find((target) => target.name === 'vip')?.sourceRoots).toEqual(['src/vip', 'src/main']);
  });

  it('marks only the ohosTest row as the test target', () => {
    const table = buildTargetTable({
      targets: [{ name: 'default' }, { name: 'vip', source: { sourceRoots: ['src/vip'] } }],
    });
    expect(table.map((target) => target.isTest)).toEqual([false, false, true]);
  });
});
