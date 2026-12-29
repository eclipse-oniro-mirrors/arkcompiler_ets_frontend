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

import JSON5 from 'json5';

import { updateInteropConfigContent } from '../../../../src/abilities/interop-config/domain/interopConfigEditor';

function additions(source: readonly string[] = [], dependency: Record<string, readonly string[]> = {}) {
  const selections = Object.entries(dependency).map(([name, files]) => [name, { static: files }]);
  return {
    ...(source.length ? { dynamic: source } : {}),
    ...(selections.length ? { dependency: { source: Object.fromEntries(selections) } } : {}),
  };
}

describe('updateInteropConfigContent', () => {
  it('returns the original text when nothing needs to be added', () => {
    const content = `{ interopEntries: { dependency: { package: ['lib'] }, }, }`;
    expect(updateInteropConfigContent(content, additions())).toBe(content);
  });

  it('only inserts items into inline source and dependency selections', () => {
    const content = `{version:'1.0.0',interopEntries:{dynamic:['old', "bracket]//",],dependency:{source:{'lib.old':{static:['old.dep']}, /*keep*/}},},}`;
    const updated = updateInteropConfigContent(
      content,
      additions(['new.ets'], { 'lib.old': ['new.dep'], 'lib.new': ['a', 'b'] }),
    );

    expect(updated).toBe(
      `{version:'1.0.0',interopEntries:{dynamic:['old', "bracket]//", "new.ets",],dependency:{source:{'lib.old':{static:['old.dep', "new.dep"]}, /*keep*/ "lib.new": {"static":["a","b"]},}},},}`,
    );
    expect(JSON5.parse(updated)).toEqual({
      version: '1.0.0',
      interopEntries: {
        dynamic: ['old', 'bracket]//', 'new.ets'],
        dependency: { source: { 'lib.old': { static: ['old.dep', 'new.dep'] }, 'lib.new': { static: ['a', 'b'] } } },
      },
    });
  });

  it('preserves comments, indentation, trailing commas and CRLF in multiline arrays', () => {
    const content = [
      '{',
      "  version: '1.0.0',",
      '  interopEntries: {',
      '    dynamic: [',
      "      'old', // keep",
      '    ],',
      '  },',
      '}',
      '',
    ].join('\r\n');
    const updated = updateInteropConfigContent(content, additions(['new1', 'new2']));

    expect(updated).toBe(
      [
        '{',
        "  version: '1.0.0',",
        '  interopEntries: {',
        '    dynamic: [',
        "      'old', // keep",
        '      "new1",',
        '      "new2",',
        '    ],',
        '  },',
        '}',
        '',
      ].join('\r\n'),
    );
    expect(updated.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('inserts a missing interopEntries field without reformatting version', () => {
    const content = `{
  // version stays
  version : '1.0.0'
}`;
    const updated = updateInteropConfigContent(content, additions(['src/new.ets'], { 'lib.new': ['Index.ats'] }));

    expect(updated).toContain(`  // version stays
  version : '1.0.0',
`);
    expect(updated.endsWith('\n}')).toBe(true);
    expect(JSON5.parse(updated)).toEqual({
      version: '1.0.0',
      interopEntries: {
        dynamic: ['src/new.ets'],
        dependency: { source: { 'lib.new': { static: ['Index.ats'] } } },
      },
    });
  });

  it('adds missing fields around comments in an empty inline object', () => {
    const content = `{ version: '1.0.0', interopEntries: { /* keep */ } }`;
    const updated = updateInteropConfigContent(content, additions(['src/a.ets'], { lib: ['a'] }));

    expect(updated).toBe(
      `{ version: '1.0.0', interopEntries: { /* keep */ "dynamic": ["src/a.ets"], "dependency": {"source":{"lib":{"static":["a"]}}} } }`,
    );
  });

  it('adds the first item to a multiline array without moving its comment', () => {
    const content = `{
  version: '1.0.0',
  interopEntries: {
    dynamic: [
      // empty selection
    ]
  }
}`;
    const updated = updateInteropConfigContent(content, additions(['new']));

    expect(updated).toContain(`    dynamic: [
      // empty selection
      "new"
    ]`);
  });

  it('places a new inline item after an existing trailing comment', () => {
    const content = `{version:'1.0.0',interopEntries:{dynamic:['old' /*keep*/]}}`;
    expect(updateInteropConfigContent(content, additions(['new']))).toBe(
      `{version:'1.0.0',interopEntries:{dynamic:['old', /*keep*/ "new"]}}`,
    );
  });

  it('preserves omitted version and unknown fields while adding entries', () => {
    const content = `{
  // user extension stays
  customOption: true,
  interopEntries: {
    customEntryOption: 'keep',
  },
}`;
    const updated = updateInteropConfigContent(content, additions(['src/new.ets']));

    expect(updated).toContain(`  // user extension stays
  customOption: true,`);
    expect(JSON5.parse(updated)).toEqual({
      customOption: true,
      interopEntries: {
        customEntryOption: 'keep',
        dynamic: ['src/new.ets'],
      },
    });
  });

  it('matches quoted dependency names and escapes newly added values', () => {
    const content = `{version:'1.0.0',interopEntries:{dependency:{source:{'@scope/lib':{static:['old']}}}}}`;
    const updated = updateInteropConfigContent(
      content,
      additions([], { '@scope/lib': ['quote"and\\slash'], '@scope/new': ['line\nbreak'] }),
    );

    expect(JSON5.parse(updated).interopEntries.dependency.source).toEqual({
      '@scope/lib': { static: ['old', 'quote"and\\slash'] },
      '@scope/new': { static: ['line\nbreak'] },
    });
    expect(updated).toContain(`'@scope/lib':{static:['old', "quote\\"and\\\\slash"]`);
  });
});
