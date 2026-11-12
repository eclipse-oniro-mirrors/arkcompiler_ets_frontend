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
import { ConsoleLogger } from '@interop-toolkits/common';

import { runDeclgen } from '../../legacy/entry';
import { DeclgenRunner } from '../../legacy/runner/runner';
import type { BuildConfig } from '../../src/engines/contracts/buildConfig';
import { initializeLogger, logger } from '../../src/logger';

jest.mock('../../src/logger', () => ({
  initializeLogger: jest.fn(),
  logger: jest.fn(() => ({ info: jest.fn() })),
}));

jest.mock('../../legacy/runner/runner', () => ({
  DeclgenRunner: jest.fn(),
}));

const mockedRunner = DeclgenRunner as jest.MockedClass<typeof DeclgenRunner>;
const mockedInitializeLogger = initializeLogger as jest.MockedFunction<typeof initializeLogger>;
const mockedLogger = logger as jest.MockedFunction<typeof logger>;

describe('legacy hvigor entry point', () => {
  let tempDir: string;
  const run = jest.fn();

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'declgen-hvigor-entry-'));
    run.mockResolvedValue(undefined);
    mockedRunner.mockImplementation(() => ({ run }) as unknown as DeclgenRunner);
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('initializes hvigor, writes the build config snapshot, and runs the legacy pipeline', async () => {
    const cachePath = path.join(tempDir, 'nested', 'cache');
    const hvigorLogger = new ConsoleLogger();
    const getHvigorConsoleLogger = jest.fn(() => hvigorLogger);
    const buildConfig = {
      buildSdkPath: path.join(tempDir, 'sdk'),
      cachePath,
      getHvigorConsoleLogger,
    } as unknown as BuildConfig;

    await runDeclgen(buildConfig);

    const pandaSdkPath = path.join(buildConfig.buildSdkPath, 'build-tools', 'ets2panda');
    expect(buildConfig.pandaSdkPath).toBe(pandaSdkPath);
    expect(getHvigorConsoleLogger).toHaveBeenCalledWith('114');
    expect(mockedInitializeLogger.mock.calls[0][0]?.('120')).toBe(hvigorLogger);
    expect(mockedLogger).toHaveBeenCalledWith('declgen');
    expect(mockedLogger.mock.results[0].value.info).toHaveBeenCalledWith('Generating interop declaration files...');

    const snapshot = JSON.parse(fs.readFileSync(path.join(cachePath, 'buildConfig.json'), 'utf-8'));
    expect(snapshot).toMatchObject({ cachePath, pandaSdkPath });
    expect(mockedRunner).toHaveBeenCalledWith(buildConfig);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(hvigorLogger);
  });
});
