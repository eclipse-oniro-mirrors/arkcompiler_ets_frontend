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
import * as common from '@interop-toolkits/common';

import { runDeclgen, type BuildConfig } from '../../../legacy/entry';
import { SentinelNotConfiguredError, WorkerTaskFailure } from '../../../legacy/errors';
import { StaticDeclgenAdapter } from '../../../legacy/adapter/staticDeclgenAdapter';
import { StaticDeclgen } from '../../../src/engines/static/declgen/declgen';
import { STATIC_SOURCE_GENERATION_FAILED, WORKER_TASK_TIMEOUT } from '../../../src/diagnostics/codes.generated';

const logger = {
  printInfo: jest.fn(),
  printDebug: jest.fn(),
  printWarn: jest.fn(),
  printError: jest.fn(),
  printErrorAndExit: jest.fn(),
};
const getHvigorConsoleLogger = jest.fn(() => logger);
let root: string;
let config: BuildConfig;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'declgen-hvigor-errors-'));
  config = {
    getHvigorConsoleLogger,
    plugins: {},
    dynamicPlugins: {},
    buildSdkPath: root,
    buildDynamicSdkPath: root,
    buildMode: 'Debug',
    buildType: 'BUILD',
    projectRootPath: root,
    cachePath: path.join(root, 'cache'),
    compileSdkVersion: 1,
    compatibleSdkVersion: 1,
    bundleName: 'bundle',
    moduleName: 'entry',
    packageName: 'entry',
    dependentModuleList: [],
    hasMainModule: true,
    modulePath: root,
    byteCodeHar: false,
    declgenBridgeConfigPath: '',
    interopConfigPath: '',
    externalApiPaths: [],
    pandaSdkPath: root,
    sdkPaths: { staticSdkPaths: [], dynamicSdkPaths: [], staticInteropSdkPaths: [], dynamicInteropSdkPaths: [] },
    sdkAliasMap: {},
  };
});

afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

it('reports a real pipeline failure once through the original Hvigor subsystem', async () => {
  await expect(runDeclgen(config)).rejects.toThrow(/^Declgen error$/);
  expect(getHvigorConsoleLogger).toHaveBeenCalledTimes(1);
  expect(getHvigorConsoleLogger).toHaveBeenCalledWith('114');
  expect(logger.printError).toHaveBeenCalledTimes(1);
  expect(logger.printError).toHaveBeenCalledWith(
    new common.LogData({ code: '11430001', description: 'Main module "entry" is missing from dependentModuleList.' }),
  );
});

it('reports an invalid module config through the current resolver with the Common Hvigor code', async () => {
  fs.writeFileSync(path.join(root, 'interop-config.json5'), '{invalid');
  const entry = {
    packageName: config.packageName,
    modulePath: root,
    sourceRoots: [root],
    entryFile: '',
    staticFiles: [],
    dynamicFiles: [],
    interopConfigPath: 'interop-config.json5',
  };
  await expect(runDeclgen({ ...config, dependentModuleList: [entry] })).rejects.toThrow(/^Declgen error$/);
  expect(logger.printError).toHaveBeenCalledTimes(1);
  expect(logger.printError).toHaveBeenCalledWith(
    expect.objectContaining({ code: '11420002', moreInfo: { cn: '', en: '' } }),
  );
});

it('prints nested user errors in order and keeps the Common Hvigor payload', async () => {
  const sentinel = new SentinelNotConfiguredError({
    description: 'Unconfigured entry',
    cause: 'a.ets',
    solutions: ['Configure a.ets'],
  });
  const invalid = new common.interopConfig.InteropConfigError({
    description: 'Invalid config',
    cause: 'parse error',
    moreInfo: { packageName: 'entry' },
  });
  const nested = new common.errors.AggregateUserError([sentinel]);
  jest
    .spyOn(common.framework.pipeline.Pipeline.prototype, 'run')
    .mockRejectedValueOnce(new common.errors.AggregateUserError([nested, invalid]));
  await expect(runDeclgen(config)).rejects.toThrow(/^Declgen error$/);
  expect(logger.printError.mock.calls).toEqual([
    [
      new common.LogData({
        code: '11430002',
        description: 'Unconfigured entry',
        cause: 'a.ets',
        solutions: ['Configure a.ets'],
      }),
    ],
    [
      new common.LogData({
        code: '11420002',
        description: 'Invalid config',
        cause: 'parse error',
        moreInfo: { cn: '', en: '' },
      }),
    ],
  ]);
});

it.each([new Error('unknown'), new common.errors.UserError({ description: 'unmapped' }), new WorkerTaskFailure([])])(
  'rejects without an extra log block for %s',
  async (error) => {
    jest.spyOn(common.framework.pipeline.Pipeline.prototype, 'run').mockRejectedValueOnce(error);
    await expect(runDeclgen(config)).rejects.toThrow(/^Declgen error$/);
    expect(logger.printError).not.toHaveBeenCalled();
  },
);

it('does not wrap snapshot failures outside the pipeline', async () => {
  const failure = new Error('snapshot write failed');
  jest.spyOn(fs.promises, 'writeFile').mockRejectedValueOnce(failure);
  await expect(runDeclgen(config)).rejects.toBe(failure);
  expect(logger.printError).not.toHaveBeenCalled();
});

it('reports each static failure with the pre-CLI worker codes before the failure signal', async () => {
  jest.spyOn(StaticDeclgen.prototype, 'run').mockImplementationOnce(async (reporter) => {
    reporter!.report({ ...WORKER_TASK_TIMEOUT, message: 'Task dropped', metadata: { cause: 'timeout' } });
    reporter!.report({ ...STATIC_SOURCE_GENERATION_FAILED, message: 'Invalid input' });
    throw new WorkerTaskFailure([]);
  });
  const files = new common.fileManager.FileManagerBuilder().build();
  const adapter = new StaticDeclgenAdapter(config, files, 'arktsconfig.json', logger);
  await expect(adapter.run([])).rejects.toBeInstanceOf(WorkerTaskFailure);
  expect(logger.printError.mock.calls).toEqual([
    [new common.LogData({ code: '11438001', description: 'Task dropped', cause: 'timeout' })],
    [new common.LogData({ code: '11438002', description: 'Invalid input' })],
  ]);
});
