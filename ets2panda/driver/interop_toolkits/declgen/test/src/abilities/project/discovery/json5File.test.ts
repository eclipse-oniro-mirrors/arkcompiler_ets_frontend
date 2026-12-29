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

import { readJson5File } from '../../../../../src/abilities/project/discovery/manifests';

/** Stand-in for a loader's error class; readJson5File constructs whatever it is given. */
class TestError extends Error {
  constructor(
    message: string,
    readonly filePath: string,
  ) {
    super(message);
    this.name = 'TestError';
  }
}

describe('readJson5File', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'declgen-json5file-test-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  function writeFile(name: string, content: string): string {
    const filePath = path.join(tempDir, name);
    fs.writeFileSync(filePath, content, 'utf-8');
    return filePath;
  }

  /** Awaits the read, asserts it rejected with the caller's error class, and returns the error. */
  async function expectTestError(action: () => Promise<unknown>): Promise<TestError> {
    try {
      await action();
    } catch (err) {
      expect(err).toBeInstanceOf(TestError);
      expect(err).toBeInstanceOf(Error);
      return err as TestError;
    }
    throw new Error('expected the action to reject');
  }

  it('parses JSON5 syntax and resolves to the object', async () => {
    const filePath = writeFile(
      'config.json5',
      ['{', '  // comment', '  "name": "entry",', '  "list": [1, 2,],', '}'].join('\n'),
    );

    await expect(readJson5File(filePath, { error: TestError })).resolves.toEqual({
      name: 'entry',
      list: [1, 2],
    });
  });

  it('strips a leading byte-order mark', async () => {
    const filePath = writeFile('config.json5', '\uFEFF{"name": "entry"}');

    await expect(readJson5File(filePath, { error: TestError })).resolves.toEqual({ name: 'entry' });
  });

  it('rejects with the caller error when the file is missing, including the hint', async () => {
    const missing = path.join(tempDir, 'no-such.json5');

    const err = await expectTestError(() => readJson5File(missing, { error: TestError, missingHint: 'hint text.' }));

    expect(err.message).toBe(`Cannot find '${missing}': hint text.`);
    expect(err.filePath).toBe(missing);
  });

  it('rejects without a hint suffix when no hint is given', async () => {
    const missing = path.join(tempDir, 'no-such.json5');

    const err = await expectTestError(() => readJson5File(missing, { error: TestError }));

    expect(err.message).toBe(`Cannot find '${missing}'`);
  });

  it('treats a file path where a directory is expected as missing', async () => {
    const filePath = writeFile('file.json5', '{}');
    const nested = path.join(filePath, 'nested.json5');

    const err = await expectTestError(() => readJson5File(nested, { error: TestError }));

    expect(err.message).toContain('Cannot find');
  });

  it('rejects with the caller error when the file is not valid JSON5', async () => {
    const filePath = writeFile('config.json5', '{ "name": ');

    const err = await expectTestError(() => readJson5File(filePath, { error: TestError }));

    expect(err.message).toContain('Cannot parse');
    expect(err.message).toContain(filePath);
    expect(err.filePath).toBe(filePath);
  });

  it('rejects with the caller error when the top level is not an object', async () => {
    const arrayFile = writeFile('array.json5', '[]');
    const numberFile = writeFile('number.json5', '42');

    expect((await expectTestError(() => readJson5File(arrayFile, { error: TestError }))).message).toContain('an array');
    expect((await expectTestError(() => readJson5File(numberFile, { error: TestError }))).message).toContain(
      'a number',
    );
  });
});
