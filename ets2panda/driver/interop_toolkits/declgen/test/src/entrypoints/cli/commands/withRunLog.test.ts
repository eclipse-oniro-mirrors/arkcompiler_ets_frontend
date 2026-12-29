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
import * as os from 'node:os';
import * as path from 'node:path';

import { withRunLog } from '../../../../../src/entrypoints/cli/commands/withRunLog';
import type { GlobalFlags, RunContext } from '../../../../../src/entrypoints/cli/context';
import { shutdownLogger } from '../../../../../src/logger';

const GLOBAL: GlobalFlags = { verbose: 0, quiet: false, dryRun: true };

describe('withRunLog', () => {
  let projectRoot: string;
  let outsideDir: string;

  beforeEach(() => {
    projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'declgen-command-project-'));
    outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'declgen-command-outside-'));
    fs.writeFileSync(path.join(projectRoot, 'build-profile.json5'), '{}\n', 'utf8');
  });

  afterEach(async () => {
    await shutdownLogger();
    fs.rmSync(projectRoot, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  });

  it('starts the run log before invoking the handler with the resolved project root', () => {
    const handler = jest.fn(
      (_options: { readonly projectDir?: string }, _context: RunContext, _global: GlobalFlags, root: string) => {
        expect(root).toBe(projectRoot);
        const logs = path.join(projectRoot, 'build', '.declgen', '.logs');
        expect(fs.readdirSync(logs).filter((name) => name.startsWith('interop-decl-'))).toHaveLength(1);
        return 7;
      },
    );
    const command = withRunLog(handler);

    expect(command({ projectDir: projectRoot }, { cwd: outsideDir }, GLOBAL)).toBe(7);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('does not invoke the handler or create a log when project-root validation fails', () => {
    const handler = jest.fn((_options: { readonly projectDir?: string }) => 0);
    const command = withRunLog(handler);

    expect(() => command({}, { cwd: outsideDir }, GLOBAL)).toThrow('is not an ArkTS project root');
    expect(handler).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(outsideDir, 'build', '.declgen'))).toBe(false);
  });
});
