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

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { LocalProperty, PropertiesParseError } from '../../../../../src/abilities/project/sdk/localProperty';

describe('LocalProperty', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'declgen-localproperty-test-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function writeProperties(content: string): string {
    const filePath = path.join(tempDir, 'local.properties');
    fs.writeFileSync(filePath, content, 'utf-8');
    return filePath;
  }

  describe('file handling', () => {
    it('throws when the property file does not exist', () => {
      const missing = path.join(tempDir, 'no-such.properties');

      expect(() => new LocalProperty(missing)).toThrow(`Property file not found: ${missing}`);
    });

    it('returns undefined for an unknown key', () => {
      const filePath = writeProperties('sdk.dir=/opt/sdk');

      expect(new LocalProperty(filePath).getProperty('no.such.key')).toBeUndefined();
    });

    it('parses an empty file without errors', () => {
      const filePath = writeProperties('');

      expect(new LocalProperty(filePath).getProperty('anything')).toBeUndefined();
    });
  });

  describe('basic key/value forms', () => {
    it('parses the canonical key=value form', () => {
      const filePath = writeProperties('sdk.dir=/opt/sdk');

      expect(new LocalProperty(filePath).getProperty('sdk.dir')).toBe('/opt/sdk');
    });

    it('strips whitespace around the separator', () => {
      const filePath = writeProperties('sdk.dir = /opt/sdk');

      expect(new LocalProperty(filePath).getProperty('sdk.dir')).toBe('/opt/sdk');
    });

    it('keeps whitespace inside the value', () => {
      const filePath = writeProperties('greeting=hello  world');

      expect(new LocalProperty(filePath).getProperty('greeting')).toBe('hello  world');
    });

    it('supports colon as the separator', () => {
      const filePath = writeProperties('sdk.dir:/opt/sdk');

      expect(new LocalProperty(filePath).getProperty('sdk.dir')).toBe('/opt/sdk');
    });

    it('supports whitespace as the separator', () => {
      const filePath = writeProperties('sdk.dir /opt/sdk');

      expect(new LocalProperty(filePath).getProperty('sdk.dir')).toBe('/opt/sdk');
    });

    it('keeps = characters inside the value', () => {
      const filePath = writeProperties('url=http://x?a=b&c=d');

      expect(new LocalProperty(filePath).getProperty('url')).toBe('http://x?a=b&c=d');
    });

    it('yields an empty value for a key without a separator', () => {
      const filePath = writeProperties('flag');

      expect(new LocalProperty(filePath).getProperty('flag')).toBe('');
    });

    it('yields an empty value when the separator ends the line', () => {
      const filePath = writeProperties('empty=');

      expect(new LocalProperty(filePath).getProperty('empty')).toBe('');
    });

    it('lets later entries override earlier ones', () => {
      const filePath = writeProperties(['first=1', 'first=2'].join('\n'));

      expect(new LocalProperty(filePath).getProperty('first')).toBe('2');
    });
  });

  describe('comments and blank lines', () => {
    it('skips # comments', () => {
      const filePath = writeProperties(['# sdk location', 'sdk.dir=/opt/sdk'].join('\n'));

      expect(new LocalProperty(filePath).getProperty('sdk.dir')).toBe('/opt/sdk');
      expect(new LocalProperty(filePath).getProperty('#')).toBeUndefined();
    });

    it('skips ! comments', () => {
      const filePath = writeProperties(['! hint', 'sdk.dir=/opt/sdk'].join('\n'));

      expect(new LocalProperty(filePath).getProperty('sdk.dir')).toBe('/opt/sdk');
    });

    it('treats # after a value as part of the value', () => {
      // Java semantics: comments only start at the beginning of a logical line.
      const filePath = writeProperties('value=1 # not a comment');

      expect(new LocalProperty(filePath).getProperty('value')).toBe('1 # not a comment');
    });

    it('skips blank lines', () => {
      const filePath = writeProperties(['', '   ', 'sdk.dir=/opt/sdk', ''].join('\n'));

      expect(new LocalProperty(filePath).getProperty('sdk.dir')).toBe('/opt/sdk');
    });
  });

  describe('line terminators', () => {
    it('parses CRLF and CR line endings', () => {
      const filePath = writeProperties('a=1\r\nb=2\rc=3');

      const properties = new LocalProperty(filePath);
      expect(properties.getProperty('a')).toBe('1');
      expect(properties.getProperty('b')).toBe('2');
      expect(properties.getProperty('c')).toBe('3');
    });

    it('parses a final line without a trailing newline', () => {
      const filePath = writeProperties('a=1\nb=2');

      const properties = new LocalProperty(filePath);
      expect(properties.getProperty('a')).toBe('1');
      expect(properties.getProperty('b')).toBe('2');
    });
  });

  describe('line continuation', () => {
    it('joins continuation lines and strips leading whitespace of the continuation', () => {
      const filePath = writeProperties(['targets=ets,js,\\', '         ets-loader'].join('\n'));

      expect(new LocalProperty(filePath).getProperty('targets')).toBe('ets,js,ets-loader');
    });

    it('does not continue on an even number of backslashes', () => {
      const filePath = writeProperties('path=C:\\\\dir');

      expect(new LocalProperty(filePath).getProperty('path')).toBe('C:\\dir');
    });

    it('continues on an odd number of backslashes before the newline', () => {
      // Three backslashes: odd count, the last one continues the logical line.
      const filePath = writeProperties(['a=1\\\\\\', 'next'].join('\n'));

      expect(new LocalProperty(filePath).getProperty('a')).toBe('1\\next');
    });

    it('keeps a lone trailing backslash when the file ends there', () => {
      const filePath = writeProperties('a=1\\');

      expect(new LocalProperty(filePath).getProperty('a')).toBe('1');
    });
  });

  describe('escapes', () => {
    it('decodes standard single-character escapes', () => {
      const filePath = writeProperties('s=a\\tb\\nc\\rd\\fe');

      expect(new LocalProperty(filePath).getProperty('s')).toBe('a\tb\nc\rd\x0ce');
    });

    it('decodes \\uXXXX escapes including surrogate pairs', () => {
      const filePath = writeProperties('s=\\u4e2d\\ud83d\\ude00');

      expect(new LocalProperty(filePath).getProperty('s')).toBe('中😀');
    });

    it('unescapes structural characters in keys and values', () => {
      const filePath = writeProperties(['a\\=b=v', 'c\\#d=x', 'e\\:f=y'].join('\n'));

      const properties = new LocalProperty(filePath);
      expect(properties.getProperty('a=b')).toBe('v');
      expect(properties.getProperty('c#d')).toBe('x');
      expect(properties.getProperty('e:f')).toBe('y');
    });

    it('drops the backslash for unknown escapes', () => {
      const filePath = writeProperties('s=\\q\\z');

      expect(new LocalProperty(filePath).getProperty('s')).toBe('qz');
    });

    it('throws PropertiesParseError for a malformed \\u escape', () => {
      const filePath = writeProperties('s=\\uZZZZ');

      const error = capture(() => new LocalProperty(filePath));
      expect(error).toBeInstanceOf(PropertiesParseError);
      expect(error).toBeInstanceOf(SyntaxError);
      expect(error!.message).toContain('line 1');
      expect(error!.message).toContain('value');
    });

    it('reports the physical line where the logical property starts', () => {
      const filePath = writeProperties(['ok=1', '', '# comment', 'bad=\\u12G4'].join('\n'));

      const error = capture(() => new LocalProperty(filePath));
      expect(error).toBeInstanceOf(PropertiesParseError);
      expect(error!.message).toContain('line 4');
    });
  });
});

function capture(action: () => void): PropertiesParseError | undefined {
  try {
    action();
    return undefined;
  } catch (error) {
    return error as PropertiesParseError;
  }
}
