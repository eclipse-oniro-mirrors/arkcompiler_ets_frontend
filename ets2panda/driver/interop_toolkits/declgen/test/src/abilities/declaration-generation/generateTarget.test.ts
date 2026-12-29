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

import { fileUtils } from '@interop-toolkits/common';
import * as declarationGeneration from '../../../../src/abilities/declaration-generation';
import { Declgen, type DeclgenWriteFile } from '../../../../src/engines/dynamic';
import { StaticDeclgen } from '../../../../src/engines/static/declgen/declgen';
import { loadUiPlugin } from '../../../../src/abilities/declaration-generation/uiPlugin';
import * as cacheManagement from '../../../../src/abilities/cache-management';
import * as ts from 'ohos-typescript';

const events: string[] = [];
let staticGate: Promise<void> = Promise.resolve();
let releaseStatic: () => void = () => undefined;

const emit = jest.fn<void, [DeclgenWriteFile]>();
const context: declarationGeneration.TargetContext = {
  projectMetadata: {
    projectRoot: '/project',
    app: {},
    buildProfile: {},
    modules: {
      all: [
        {
          origin: 'project',
          packageName: 'entry',
          targets: [],
          name: 'entry',
          type: 'entry',
          language: fileUtils.Language.STATIC,
          rootDir: '/project',
          entryFile: undefined,
          version: undefined,
        },
      ],
      byPackageName: new Map(),
    },
    dependencies: { edges: [], sdkNamespaces: new Map() },
    sources: new Map(),
  },
  sdk: {
    buildTools: { static: '/sdk/static', dynamic: '/sdk/dynamic' },
    roots: { static: {}, dynamic: {} },
    plugins: { static: {}, dynamic: {} },
    apis: { static: [], dynamic: [] },
    interopApis: { static: [], dynamic: [] },
  },
  targetLayout: cacheManagement.createCacheLayout('/cache').target('default'),
};
const staticInput = { sourcePath: '/project/static.ats', outputPath: '/out/static.d.ets', language: 'static' } as const;
const dynamicInput = {
  sourcePath: '/project/dynamic.ets',
  outputPath: '/out/dynamic.d.ats',
  language: 'dynamic',
} as const;

jest.mock('ohos-typescript', () => ({
  readConfigFile: jest.fn(() => ({ config: { compilerOptions: { target: 8 } } })),
  convertCompilerOptionsFromJson: jest.fn((options) => ({ options })),
  flattenDiagnosticMessageText: jest.fn(),
  sys: { readFile: jest.fn(), newLine: '\n' },
}));

jest.mock('../../../../src/engines/static/declgen/declgen', () => ({
  StaticDeclgen: jest.fn().mockImplementation(() => ({
    diagnostics: { drain: () => [] },
    run: async () => {
      events.push('static:start');
      await staticGate;
      events.push('static:end');
    },
  })),
}));

jest.mock('../../../../src/engines/dynamic', () => ({
  Declgen: jest.fn().mockImplementation(() => ({
    run: () => {
      events.push('dynamic');
      return { affectedFiles: new Set([dynamicInput.sourcePath]), emit };
    },
  })),
  logger: { Logger: { init: jest.fn() }, SilentLogger: jest.fn() },
}));

jest.mock('../../../../src/abilities/declaration-generation/uiPlugin', () => ({
  loadUiPlugin: jest.fn(() => []),
}));

describe('declarationGeneration.generateTargetDeclarations', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    events.length = 0;
    staticGate = Promise.resolve();
  });

  it('skips both engines when no outputs are planned', async () => {
    await expect(declarationGeneration.generateTargetDeclarations({ ...context, artifacts: [] })).resolves.toEqual({
      target: 'default',
      artifacts: [],
    });
    expect(StaticDeclgen).not.toHaveBeenCalled();
    expect(Declgen).not.toHaveBeenCalled();
  });

  it('does not claim a static write without per-file evidence', async () => {
    const result = await declarationGeneration.generateTargetDeclarations({ ...context, artifacts: [staticInput] });
    expect(result.artifacts).toEqual([{ outputPath: staticInput.outputPath, status: 'unknown' }]);
    expect(StaticDeclgen).toHaveBeenCalledWith(
      expect.objectContaining({ cachePath: context.targetLayout.staticDeclgen }),
      [staticInput.sourcePath],
      '/cache/default/default/arktsconfig.json',
    );
    expect(Declgen).not.toHaveBeenCalled();
  });

  it('propagates static failure without starting dynamic generation', async () => {
    const failure = new Error('native generation failed');
    staticGate = Promise.reject(failure);
    await expect(
      declarationGeneration.generateTargetDeclarations({ ...context, artifacts: [dynamicInput, staticInput] }),
    ).rejects.toBe(failure);
    expect(Declgen).not.toHaveBeenCalled();
  });

  it('rejects an unmapped dynamic output without running the static engine', async () => {
    emit.mockImplementationOnce((write) => write('/project/other.ets', 'content', { hash: 'hash' }));
    await expect(
      declarationGeneration.generateTargetDeclarations({ ...context, artifacts: [dynamicInput] }),
    ).rejects.toThrow('/project/other.ets');
    expect(StaticDeclgen).not.toHaveBeenCalled();
  });

  it('does not start dynamic declgen before static declgen finishes', async () => {
    staticGate = new Promise<void>((resolve) => {
      releaseStatic = resolve;
    });
    const running = declarationGeneration.generateTargetDeclarations({
      ...context,
      artifacts: [dynamicInput, staticInput],
    });
    await new Promise(setImmediate);

    expect(events).toEqual(['static:start']);
    expect(Declgen).not.toHaveBeenCalled();
    releaseStatic();
    const result = await running;
    expect(result.artifacts).toEqual([
      { outputPath: staticInput.outputPath, status: 'unknown' },
      { outputPath: dynamicInput.outputPath, status: 'unknown' },
    ]);

    expect(events).toEqual(['static:start', 'static:end', 'dynamic']);
    expect(StaticDeclgen).toHaveBeenCalledTimes(1);
    expect(loadUiPlugin).toHaveBeenCalledWith(context.sdk.plugins.dynamic);
    expect(Declgen).toHaveBeenCalledWith(expect.objectContaining({ plugins: [] }), expect.anything());
    expect(ts.convertCompilerOptionsFromJson).toHaveBeenCalledWith({ target: 8 }, '/cache/default/default');
  });
});
