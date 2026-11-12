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

import * as declarationPlanning from '../../../../src/abilities/declaration-planning';

describe('declarationPlanning.createDeclarationPlan', () => {
  const selection = { product: 'release', targets: ['default'] };
  const index = {
    staticSourceFiles: new Set(['/src/a.ats']),
    dynamicSourceFiles: new Set(['/src/b.ets']),
    queryInteropDeclarationFile: (source: string) => (source === '/src/a.ats' ? '/out/a.d.ets' : '/out/b.d.ats'),
  };

  it('plans both languages from the supplied index and skips non-module dependencies', () => {
    const closures = new Map([['default', ['/src/a.ats', '/sdk/lib.d.ts', '/src/b.ets']]]);
    expect(declarationPlanning.createDeclarationPlan(selection, closures, index, 'partial')).toEqual({
      product: 'release',
      scope: 'partial',
      targets: [
        {
          target: 'default',
          artifacts: [
            { sourcePath: '/src/a.ats', outputPath: '/out/a.d.ets', language: 'static' },
            { sourcePath: '/src/b.ets', outputPath: '/out/b.d.ats', language: 'dynamic' },
          ],
        },
      ],
    });
  });

  it('does not treat unresolved targets or missing output mappings as empty selections', () => {
    expect(() => declarationPlanning.createDeclarationPlan(selection, new Map(), index, 'complete')).toThrow(
      'Missing dependency closure',
    );
    const closures = new Map([['default', ['/src/a.ats']]]);
    expect(() =>
      declarationPlanning.createDeclarationPlan(
        selection,
        closures,
        { ...index, queryInteropDeclarationFile: () => undefined },
        'partial',
      ),
    ).toThrow('Output path for /src/a.ats');
  });
});

describe('declarationPlanning.deduplicateTargetClosures', () => {
  it('assigns files to the first target with default first and other targets sorted', () => {
    const closures = new Map([
      ['vip', ['shared', 'default-only', 'vip-phone-shared', 'vip-only']],
      ['phone', ['shared', 'default-only', 'vip-phone-shared', 'phone-only']],
      ['default', ['shared', 'default-only']],
    ]);

    const expected = [
      ['default', ['shared', 'default-only']],
      ['phone', ['vip-phone-shared', 'phone-only']],
      ['vip', ['vip-only']],
    ];
    expect([...declarationPlanning.deduplicateTargetClosures(closures)]).toEqual(expected);
    expect([...declarationPlanning.deduplicateTargetClosures(new Map([...closures].reverse()))]).toEqual(expected);
  });

  it('preserves empty selections and targets whose files were all claimed', () => {
    expect(declarationPlanning.deduplicateTargetClosures(new Map())).toEqual(new Map());
    const closures = new Map([
      ['phone', ['shared']],
      ['default', ['shared']],
    ]);
    expect(declarationPlanning.deduplicateTargetClosures(closures).get('phone')).toEqual([]);
    expect(closures.get('phone')).toEqual(['shared']);
  });

  it('deduplicates without default and preserves a single target', () => {
    const withoutDefault = new Map([
      ['vip', ['shared', 'vip-only']],
      ['phone', ['shared', 'phone-only']],
    ]);
    expect([...declarationPlanning.deduplicateTargetClosures(withoutDefault)]).toEqual([
      ['phone', ['shared', 'phone-only']],
      ['vip', ['vip-only']],
    ]);
    const single = new Map([['default', ['shared']]]);
    expect(declarationPlanning.deduplicateTargetClosures(single)).toBe(single);
  });
});
