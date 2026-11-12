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

import * as fs from 'node:fs';
import * as path from 'node:path';

import { GenerateWorkflow } from '../../../src/workflows/generate';
import { runAddWorkflow } from '../../../src/workflows/add';

import { createTestProject } from './fixtures/project';

describe('runAddWorkflow', () => {
  let tempDir: string;
  let projectRoot: string;

  beforeEach(() => {
    ({ tempDir, projectRoot } = createTestProject());
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('keeps a committed add and propagates a subsequent generation error', async () => {
    const file = path.join(projectRoot, 'entry', 'src', 'main', 'ets', 'Index.ets');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'export const value = 1;');
    const config = path.join(projectRoot, 'entry', 'interop-config.json5');
    const workflow = new GenerateWorkflow(async (plan) => {
      expect(plan.entryFiles).toEqual([file]);
      expect(fs.readFileSync(config, 'utf8')).toContain('Index.ets');
      throw new Error('generation failed');
    });
    await expect(
      runAddWorkflow({ files: [file], generate: true }, projectRoot, projectRoot, false, workflow, jest.fn()),
    ).rejects.toThrow('generation failed');
    expect(fs.existsSync(config)).toBe(true);
  });
});
