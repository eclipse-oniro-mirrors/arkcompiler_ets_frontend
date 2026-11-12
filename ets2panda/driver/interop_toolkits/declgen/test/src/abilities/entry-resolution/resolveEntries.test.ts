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

import * as entryResolution from '../../../../src/abilities/entry-resolution';
import type * as projectAbility from '../../../../src/abilities/project';
import * as common from '@interop-toolkits/common';

describe('entryResolution.resolveTargetEntries', () => {
  it('filters explicit and module entries by target and removes duplicates', () => {
    const shared = '/project/entry/src/main/Shared.ets';
    const defaultOnly = '/project/entry/src/main/Default.ets';
    const vipOnly = '/project/entry/src/vip/Vip.ets';
    const staticOnly = '/project/entry/src/main/Static.ats';
    const outside = '/project/other/Outside.ets';
    const { DYNAMIC, STATIC } = common.fileUtils.Language;
    const sources: projectAbility.ProjectMetadata['sources'] = new Map([
      [
        'entry',
        [
          { path: shared, language: DYNAMIC, targets: ['default', 'vip'], isEntry: false },
          { path: defaultOnly, language: DYNAMIC, targets: ['default'], isEntry: false },
          { path: vipOnly, language: DYNAMIC, targets: ['vip'], isEntry: false },
          { path: staticOnly, language: STATIC, targets: ['default', 'vip'], isEntry: false },
        ],
      ],
    ]);
    const selection = {
      entryFiles: [defaultOnly, vipOnly, defaultOnly, shared, staticOnly, outside],
      entryModules: ['entry'],
      targets: ['default', 'vip'],
    };

    expect([...entryResolution.resolveTargetEntries(selection, sources)]).toEqual([
      ['default', { staticFiles: [staticOnly], dynamicFiles: [defaultOnly, shared] }],
      ['vip', { staticFiles: [staticOnly], dynamicFiles: [vipOnly, shared] }],
    ]);
  });

  it('does not infer target ownership for an unknown file or package', () => {
    const selection = {
      entryFiles: ['/project/unknown.ets'],
      entryModules: ['unknown'],
      targets: ['default'],
    };

    expect(entryResolution.resolveTargetEntries(selection, new Map()).get('default')).toEqual({
      staticFiles: [],
      dynamicFiles: [],
    });
  });
});
