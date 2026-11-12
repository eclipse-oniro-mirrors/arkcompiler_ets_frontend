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

import { promises as fs } from 'node:fs';

import {
  errorFilePath,
  errorMessage,
  findingFromError,
  ModelFindingsError,
} from '../../../../../src/abilities/project/discovery/errors';

describe('model error vocabulary', () => {
  describe('errorMessage', () => {
    it('extracts the message of real and foreign errors, stringifying everything else', async () => {
      expect(errorMessage(new Error('plain'))).toBe('plain');
      // A node core rejection under jest's sandbox comes from another realm:
      // no instanceof works, the shape is all there is.
      const nodeError = await fs.readFile('/declgen-no-such-file/errors.test').catch((err) => err);
      expect(errorMessage(nodeError)).toContain('ENOENT');
      expect(errorMessage({ message: 'foreign' })).toBe('foreign');
      expect(errorMessage('bare string')).toBe('bare string');
      expect(errorMessage(42)).toBe('42');
    });
  });

  describe('errorFilePath', () => {
    it('extracts the file path only when the error carries a string one', () => {
      expect(errorFilePath({ message: 'm', filePath: '/a/b' })).toBe('/a/b');
      expect(errorFilePath({ message: 'm' })).toBeUndefined();
      expect(errorFilePath({ message: 'm', filePath: 7 })).toBeUndefined();
      expect(errorFilePath('bare string')).toBeUndefined();
    });
  });

  describe('findingFromError', () => {
    it('composes message and file path into a finding', () => {
      expect(findingFromError({ message: 'm', filePath: '/a/b' })).toEqual({
        message: 'm',
        filePath: '/a/b',
      });
    });
  });

  describe('ModelFindingsError', () => {
    it('carries the findings and names the count and the first one', () => {
      const findings = [{ message: 'first problem' }, { message: 'second problem', filePath: '/a/oh-package.json5' }];
      const error = new ModelFindingsError(findings);
      expect(error).toBeInstanceOf(ModelFindingsError);
      expect(error.name).toBe('ModelFindingsError');
      expect(error.findings).toBe(findings);
      expect(error.message).toContain('(2 finding(s))');
      expect(error.message).toContain('first problem');
    });
  });
});
