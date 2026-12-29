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

import fs from 'fs';
import os from 'os';
import path from 'path';
import { Es2pandaNativeModule } from '../../src/common/Es2pandaNativeModule';
import { global as Es2pandaGlobal } from '../../src/common/global';
import { NativePtrDecoder } from '../../src/common/Platform';
import * as privateUtils from '../../src/common/private';
import { AstNodeType, NodeInfo } from '../../src/common/types';
import { Lsp } from '../../src/lsp/lsp_helper';
import { LspDiagsNode, LspNode, LspNodeInfo, LspReferenceData, LspRenameLocation } from '../../src/lsp/lspNode';

interface MockContext {
  id: string;
}

interface MockConfig {
  peer: string;
}

interface SwitchCall {
  context: MockContext;
  configPath: string;
}

interface PrepareCall {
  context: MockContext;
  fileName: string;
  source: string;
  isChanged: number;
}

interface DeleteProgramCall {
  context: MockContext;
  fileName: string;
}

interface MockFileCache {
  fileContent: string;
  fileConfig: MockConfig;
  fileContext: MockContext;
  fileHash: string;
  arktsConfigPath: string;
}

interface MockModuleInfo {
  packageName: string;
  arktsConfigFile: string;
  moduleRootPath?: string;
}

interface MockBuildConfig {
  packageName?: string;
  declgenOutDir: string;
  compileFiles?: string[];
}

interface MockDeclChange {
  declPath: string;
  importKeys: string[];
  content: string;
}

interface MockPublicApi {
  _SwitchArkTsConfig: (context: MockContext, configPath: string) => number;
  _IncrementalPrepareProgram: (context: MockContext, fileName: string, source: string, isChanged: number) => number;
  _DeleteProgramForFile: (context: MockContext, fileName: string) => number;
  _DeleteDependantProgramsForFiles: (context: MockContext, rootFilePath: string) => number;
}

interface MockEs2pandaApi {
  _getSyntacticDiagnostics?: (context: MockContext) => number;
  _getDiags?: (peer: number) => number;
  _getNodeInfosByDefinitionData?: (context: MockContext, fileName: string, start: number) => number;
  _getReferencesAtPositionFromIndex?: (context: MockContext, offset: number) => number;
  _getReferenceInfos?: (peer: number) => number;
  _getReferenceFileName?: (peer: number) => string;
  _getReferenceStart?: (peer: number) => number;
  _getReferenceLength?: (peer: number) => number;
  _findRenameLocationsFromIndex?: (context: MockContext, offset: number) => number;
  _getRenameLocationFileName?: (peer: number) => string;
  _getRenameLocationStart?: (peer: number) => number;
  _getRenameLocationEnd?: (peer: number) => number;
  _getRenameLocationLine?: (peer: number) => number;
  _renameLocationHasPrefixText?: (peer: number) => boolean;
  _renameLocationHasSuffixText?: (peer: number) => boolean;
  _getNameByNodeInfo?: (peer: number) => string;
  _getKindByNodeInfo?: (peer: number) => string;
  _getParamNumberByNodeInfo?: (peer: number) => number;
  _CreateNodeInfoPtr?: (name: string, kind: number, paramNumber: number) => number;
  _getDefinitionDataFromNode?: (context: MockContext, nodeInfoPtrs: Uint8Array, length: number) => number;
  _GetStartFromDef?: (peer: number) => number;
  _getLengthFromDef?: (peer: number) => number;
  _ReleaseNativePointerArray?: () => void;
}

interface GlobalTestAccessor {
  _es2pandaPublic: Partial<Es2pandaNativeModule> | MockPublicApi | undefined;
  _es2panda: Partial<Es2pandaNativeModule> | MockEs2pandaApi | undefined;
}

interface TestLspInternals {
  enablePerfMetric: boolean;
  pathConfig?: { buildSdkPath: string };
  defaultBuildConfig?: { interopApiPath?: string };
  declFileMap: Record<string, string>;
  moduleInfos: Record<string, MockModuleInfo>;
  buildConfigs: Record<string, MockBuildConfig>;
  filesMap: Map<string, MockFileCache>;
  inMemoryFileContents: Map<string, string>;
  compiledFileHashes: Map<string, string>;
  compiledFileConfigs: Map<string, string>;
  loadedArkTsConfigs: Set<string>;
  loadedDeclBindings?: Map<string, string>;
  configSwitchCount?: number;
  diagnosticFiles: Set<string>;
  pendingInitialDiagnosticFiles: Set<string>;
  pendingInvalidationRoots: Set<string>;
  pendingDeclIndexByPath: Map<string, unknown>;
  arktsConfigHashes: Map<string, string>;
  lastQueryTimestamp: number;
  consecutiveEditsCount: number;
  disposed: boolean;
  computeContentHash: (content: string) => string;
  normalizePathForComparison: (filePath: string) => string;
  hasArkTsConfigSwitchSupport: () => boolean;
  modifyFilesMap: (fileName: string, fileContent: { newDoc: string }) => void;
  deleteFromFilesMap: (fileName: string) => void;
  switchContextArkTsConfig: (context: MockContext, arktsConfigPath: string) => boolean;
  getAdaptiveRecycleDelay: () => number;
  clearActiveContextState: () => void;
  withFileCacheForQuery: <T>(
    fileName: string,
    query: (fc: MockFileCache) => T | undefined,
    forceRecompile?: boolean
  ) => T | undefined;
  prepareFileCache: (
    fileName: string,
    fileContent: { newDoc: string },
    preferModuleArkTsConfig?: boolean,
    forceRecompile?: boolean
  ) => MockFileCache | undefined;
  applyConfigSync: () => void;
  getSyntacticDiagnostics: (filename: string) => LspDiagsNode | undefined;
  getNodeInfos: (
    paramFileName: string,
    fileName: string,
    start: number,
    activeContext?: MockContext
  ) => LspNodeInfo[] | undefined;
  getReferencesFromFileCache: (filename: string, offset: number) => LspReferenceData[] | undefined;
  findRenameLocationsFromFileCache: (filename: string, offset: number) => LspRenameLocation[] | undefined;
  getAtPositionByNodeInfos: (
    declFilePath: string,
    nodeInfos: NodeInfo[],
    type: 'definition' | 'reference' | 'renameLocation'
  ) => LspNode | undefined;
  scheduleIdleContextRecycle: () => void;
  proceedPreparedContext: () => void;
  tryBuildSymbolReferenceIndexWithExternal: () => void;
  updateDiagnosticFilesForContext: () => void;
  getFileSource: (filePath: string) => string;
  withTemporaryFileCacheForQuery: (fileName: string) => undefined;
  destroyContext: (cfg: MockConfig, ctx: MockContext) => void;
  createFileCache: () => undefined;
  createContext: (fileName?: string) => [MockConfig, MockContext] | undefined;
  collectChangedConfigFiles: () => Set<string>;
  collectChangedDecls: () => MockDeclChange[];
  convertDiagnosticsToUtf16: () => void;
  markDiagnosticFile: () => void;
}

interface TestEnv {
  lsp: TestLspInternals;
  switchCalls: SwitchCall[];
  prepareCalls: PrepareCall[];
  deleteProgramCalls: DeleteProgramCall[];
  tempQueryCalls: string[];
  destroyCalls: Array<[MockConfig, MockContext]>;
  previousPublicApi: Partial<Es2pandaNativeModule> | MockPublicApi | undefined;
  previousEs2panda: Partial<Es2pandaNativeModule> | MockEs2pandaApi | undefined;
  tempDir: string;
  setPrepareReturnCode: (code: number) => void;
}

function asGlobalAccessor(): GlobalTestAccessor {
  return Es2pandaGlobal as unknown as GlobalTestAccessor;
}

interface CrossModuleMockState {
  switchCalls: SwitchCall[];
  prepareCalls: PrepareCall[];
  deleteProgramCalls: DeleteProgramCall[];
  tempQueryCalls: string[];
  destroyCalls: Array<[MockConfig, MockContext]>;
  setPrepareReturnCode: (code: number) => void;
}

function initCrossModuleLspState(
  lsp: TestLspInternals,
  tempDir: string,
  entryFile: string,
  entryConfig: string,
  harFile: string,
  harConfig: string,
  entrySource: string,
  harSource: string
): void {
  const activeContext: MockContext = { id: 'ctx-1' };
  const activeConfig: MockConfig = { peer: 'cfg-1' };
  const entryResolved = path.resolve(entryFile);
  const harResolved = path.resolve(harFile);
  lsp.enablePerfMetric = false;
  lsp.moduleInfos = {
    [entryResolved]: { packageName: 'entry', arktsConfigFile: entryConfig },
    [harResolved]: { packageName: 'har', arktsConfigFile: harConfig }
  };
  lsp.buildConfigs = {
    entry: { packageName: 'entry', declgenOutDir: path.join(tempDir, 'decl-entry'), compileFiles: [entryFile] },
    har: { packageName: 'har', declgenOutDir: path.join(tempDir, 'decl-har'), compileFiles: [harFile] }
  };
  lsp.filesMap = new Map([
    [
      entryFile,
      {
        fileContent: entrySource,
        fileConfig: activeConfig,
        fileContext: activeContext,
        fileHash: lsp.computeContentHash(entrySource),
        arktsConfigPath: entryConfig
      }
    ]
  ]);
  lsp.inMemoryFileContents = new Map();
  lsp.compiledFileHashes = new Map([[entryFile, lsp.computeContentHash(entrySource)], [harFile, lsp.computeContentHash(harSource)]]);
  // Simulate initAstCache() having compiled harFile under entryConfig first.
  lsp.compiledFileConfigs = new Map([[entryFile, entryConfig], [harFile, entryConfig]]);
  lsp.loadedArkTsConfigs = new Set([lsp.normalizePathForComparison(entryConfig)]);
  lsp.loadedDeclBindings = new Map();
  lsp.configSwitchCount = 0;
  lsp.diagnosticFiles = new Set();
  lsp.pendingInitialDiagnosticFiles = new Set();
  lsp.pendingInvalidationRoots = new Set();
  lsp.pendingDeclIndexByPath = new Map();
  lsp.arktsConfigHashes = new Map();
  lsp.lastQueryTimestamp = 0;
  lsp.consecutiveEditsCount = 0;
  lsp.disposed = false;
}

function stubNoOpLspCallbacks(
  lsp: TestLspInternals,
  harFile: string,
  entrySource: string,
  harSource: string,
  tempQueryCalls: string[],
  destroyCalls: Array<[MockConfig, MockContext]>
): void {
  lsp.scheduleIdleContextRecycle = (): void => {};
  lsp.proceedPreparedContext = (): void => {};
  lsp.tryBuildSymbolReferenceIndexWithExternal = (): void => {};
  lsp.updateDiagnosticFilesForContext = (): void => {};
  lsp.getFileSource = (filePath: string): string => (filePath === harFile ? harSource : entrySource);
  lsp.withTemporaryFileCacheForQuery = (fileName: string): undefined => {
    tempQueryCalls.push(fileName);
    return undefined;
  };
  lsp.destroyContext = (cfg: MockConfig, ctx: MockContext): void => {
    destroyCalls.push([cfg, ctx]);
  };
  lsp.createFileCache = (): undefined => {
    throw new Error('createFileCache should not be called when switching ArkTsConfig in place');
  };
}

function installCrossModuleMocks(
  lsp: TestLspInternals,
  harFile: string,
  entrySource: string,
  harSource: string,
  switchReturnCode: number
): CrossModuleMockState {
  const switchCalls: SwitchCall[] = [];
  const prepareCalls: PrepareCall[] = [];
  const deleteProgramCalls: DeleteProgramCall[] = [];
  const tempQueryCalls: string[] = [];
  const destroyCalls: Array<[MockConfig, MockContext]> = [];
  let overridePrepareReturn: number | undefined = undefined;
  const globalAcc = asGlobalAccessor();
  globalAcc._es2pandaPublic = {
    _SwitchArkTsConfig: (context: MockContext, configPath: string): number => {
      switchCalls.push({ context, configPath });
      return switchReturnCode;
    },
    _IncrementalPrepareProgram: (context: MockContext, fileName: string, source: string, isChanged: number): number => {
      prepareCalls.push({ context, fileName, source, isChanged });
      return overridePrepareReturn !== undefined ? overridePrepareReturn : isChanged === 1 ? 0 : 1;
    },
    _DeleteProgramForFile: (context: MockContext, fileName: string): number => {
      deleteProgramCalls.push({ context, fileName });
      return 0;
    },
    _DeleteDependantProgramsForFiles: (): number => 0
  };
  globalAcc._es2panda = {};
  stubNoOpLspCallbacks(lsp, harFile, entrySource, harSource, tempQueryCalls, destroyCalls);
  return {
    switchCalls,
    prepareCalls,
    deleteProgramCalls,
    tempQueryCalls,
    destroyCalls,
    setPrepareReturnCode: (code: number): void => {
      overridePrepareReturn = code;
    }
  };
}

function createCrossModuleLspForTest(
  entryFile: string,
  entryConfig: string,
  harFile: string,
  harConfig: string,
  entrySource: string,
  harSource: string,
  switchReturnCode: number = 0
): TestEnv {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-cross-module-switch-'));
  fs.writeFileSync(entryConfig, '{"entry":true}', 'utf8');
  fs.writeFileSync(harConfig, '{"har":true}', 'utf8');
  fs.writeFileSync(entryFile, entrySource, 'utf8');
  fs.writeFileSync(harFile, harSource, 'utf8');

  const lsp = Object.create(Lsp.prototype) as unknown as TestLspInternals;
  initCrossModuleLspState(lsp, tempDir, entryFile, entryConfig, harFile, harConfig, entrySource, harSource);
  const globalAcc = asGlobalAccessor();
  const previousPublicApi = globalAcc._es2pandaPublic;
  const previousEs2panda = globalAcc._es2panda;
  const mocks = installCrossModuleMocks(lsp, harFile, entrySource, harSource, switchReturnCode);

  return {
    lsp,
    ...mocks,
    previousPublicApi,
    previousEs2panda,
    tempDir
  };
}

describe('Lsp cross-module in-place ArkTsConfig switch', () => {
  test('cross-module query switches ArkTsConfig, drops stale program on mismatch once, then reuses AST', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-switch-ut-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ets');
    const harFile = path.join(baseDir, 'Har.ets');
    const env = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { Foo } from 'har';\n",
      'export class Foo {}\n'
    );

    try {
      const seenConfigsDuringQuery: string[] = [];
      // 1st cross-module query on harFile: compiled under entryConfig -> recompiles without deleting deps.
      const res1 = env.lsp.withFileCacheForQuery(harFile, (fc: MockFileCache) => {
        seenConfigsDuringQuery.push(fc.arktsConfigPath);
        return 'ok-1';
      });
      expect(res1).toBe('ok-1');
      expect(seenConfigsDuringQuery).toEqual([harConfig]);
      expect(env.tempQueryCalls).toEqual([]);
      expect(env.destroyCalls).toEqual([]);
      expect(env.deleteProgramCalls).toEqual([]);
      expect(env.switchCalls.map((c) => c.configPath)).toEqual([harConfig, entryConfig]);
      expect(env.prepareCalls.map((p) => [p.fileName, p.isChanged])).toEqual([
        [harFile, 1],
        [entryFile, 0]
      ]);
      expect(Array.from(env.lsp.filesMap.keys())).toEqual([entryFile]);
      expect(env.lsp.filesMap.get(entryFile)?.arktsConfigPath).toBe(entryConfig);

      // 2nd cross-module query on harFile: already compiled under harConfig -> reuses AST without deleting.
      env.prepareCalls.length = 0;
      env.switchCalls.length = 0;
      env.deleteProgramCalls.length = 0;
      const res2 = env.lsp.withFileCacheForQuery(harFile, (fc: MockFileCache) => {
        seenConfigsDuringQuery.push(fc.arktsConfigPath);
        return 'ok-2';
      });
      expect(res2).toBe('ok-2');
      expect(seenConfigsDuringQuery).toEqual([harConfig, harConfig]);
      expect(env.deleteProgramCalls).toEqual([]);
      expect(env.switchCalls.map((c) => c.configPath)).toEqual([harConfig, entryConfig]);
      expect(env.prepareCalls.map((p) => [p.fileName, p.isChanged])).toEqual([
        [harFile, 0],
        [entryFile, 0]
      ]);
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(env.tempDir, { recursive: true, force: true });
      fs.rmSync(baseDir, { recursive: true, force: true });
    }
  });

  test('cross-module edit switches ArkTsConfig in place and rolls back on prepare failure', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-switch-edit-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ets');
    const harFile = path.join(baseDir, 'Har.ets');
    const env = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { Foo } from 'har';\n",
      'export class Foo {}\n'
    );

    try {
      // Simulate IncrementalPrepareProgram failure on harFile: switch must roll back and restore entryFile.
      const pubApi = asGlobalAccessor()._es2pandaPublic as MockPublicApi;
      const normalPrepare = pubApi._IncrementalPrepareProgram;
      pubApi._IncrementalPrepareProgram = (
        context: MockContext,
        fileName: string,
        source: string,
        isChanged: number
      ): number => {
        if (fileName === harFile) {
          env.prepareCalls.push({ context, fileName, source, isChanged });
          return -1;
        }
        return normalPrepare(context, fileName, source, isChanged);
      };
      const failed = env.lsp.prepareFileCache(harFile, { newDoc: 'export class Broken {}\n' }, true, false);
      expect(failed).toBeUndefined();
      expect(env.switchCalls.map((c) => c.configPath)).toEqual([harConfig, entryConfig]);
      expect(env.destroyCalls).toEqual([]);
      expect(env.lsp.filesMap.get(entryFile)?.arktsConfigPath).toBe(entryConfig);

      // Simulate normal prepare success.
      pubApi._IncrementalPrepareProgram = normalPrepare;
      env.switchCalls.length = 0;
      env.prepareCalls.length = 0;
      const editedHar = 'export class Foo { x: number = 1; }\n';
      const updated = env.lsp.prepareFileCache(harFile, { newDoc: editedHar }, true, false);
      expect(updated).toBeDefined();
      expect(updated?.arktsConfigPath).toBe(harConfig);
      expect(env.destroyCalls).toEqual([]);
      expect(env.switchCalls.map((c) => c.configPath)).toEqual([harConfig]);
      expect(env.prepareCalls.map((p) => [p.fileName, p.isChanged])).toEqual([[harFile, 1]]);
      expect(env.lsp.filesMap.get(harFile)?.arktsConfigPath).toBe(harConfig);
      expect(env.lsp.loadedArkTsConfigs.has(env.lsp.normalizePathForComparison(harConfig))).toBe(true);
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(env.tempDir, { recursive: true, force: true });
      fs.rmSync(baseDir, { recursive: true, force: true });
    }
  });

  test('applyConfigSync destroys active Context if any loaded non-active module config changed', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-switch-sync-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ets');
    const harFile = path.join(baseDir, 'Har.ets');
    const env = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { Foo } from 'har';\n",
      'export class Foo {}\n'
    );

    try {
      env.lsp.withFileCacheForQuery(harFile, () => 'warm');
      env.lsp.collectChangedConfigFiles = (): Set<string> => new Set([harConfig]);
      env.lsp.collectChangedDecls = (): MockDeclChange[] => [];

      env.lsp.applyConfigSync();
      expect(env.destroyCalls.length).toBe(1);
      expect(env.lsp.filesMap.size).toBe(0);
      expect(env.lsp.compiledFileHashes.size).toBe(0);
      expect(env.lsp.loadedArkTsConfigs.size).toBe(0);
      expect(env.lsp.compiledFileConfigs.size).toBe(0);
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(env.tempDir, { recursive: true, force: true });
      fs.rmSync(baseDir, { recursive: true, force: true });
    }
  });

  test('falls back to temporary Context when switchArkTsConfig capability is absent or returns -1', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-switch-fallback-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ets');
    const harFile = path.join(baseDir, 'Har.ets');

    const envFail = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { Foo } from 'har';\n",
      'export class Foo {}\n',
      -1
    );
    try {
      envFail.lsp.withFileCacheForQuery(harFile, () => 'should-fallback');
      expect(envFail.tempQueryCalls).toEqual([harFile]);
      expect(envFail.prepareCalls).toEqual([]);
    } finally {
      asGlobalAccessor()._es2pandaPublic = envFail.previousPublicApi;
      asGlobalAccessor()._es2panda = envFail.previousEs2panda;
      fs.rmSync(envFail.tempDir, { recursive: true, force: true });
    }

    const envAbsent = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { Foo } from 'har';\n",
      'export class Foo {}\n'
    );
    try {
      expect(envAbsent.lsp.hasArkTsConfigSwitchSupport()).toBe(true);
      const pubApi = asGlobalAccessor()._es2pandaPublic as MockPublicApi;
      pubApi._SwitchArkTsConfig =
        Es2pandaNativeModule.prototype._SwitchArkTsConfig as unknown as MockPublicApi['_SwitchArkTsConfig'];
      expect(envAbsent.lsp.hasArkTsConfigSwitchSupport()).toBe(false);
      envAbsent.lsp.withFileCacheForQuery(harFile, () => 'should-fallback');
      expect(envAbsent.tempQueryCalls).toEqual([harFile]);
    } finally {
      asGlobalAccessor()._es2pandaPublic = envAbsent.previousPublicApi;
      asGlobalAccessor()._es2panda = envAbsent.previousEs2panda;
      fs.rmSync(envAbsent.tempDir, { recursive: true, force: true });
      fs.rmSync(baseDir, { recursive: true, force: true });
    }
  });

  test('getSyntacticDiagnostics refreshes files pending initial diagnostics', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-switch-syn-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ets');
    const harFile = path.join(baseDir, 'Har.ets');
    const env = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { Foo } from 'har';\n",
      'export class Foo {}\n'
    );
    const decodeSpy = jest.spyOn(NativePtrDecoder.prototype, 'decode').mockReturnValue([]);

    try {
      env.lsp.pendingInitialDiagnosticFiles.add(harFile);
      env.lsp.compiledFileConfigs.set(harFile, harConfig);
      const mockEs2panda = asGlobalAccessor()._es2panda as MockEs2pandaApi;
      mockEs2panda._getSyntacticDiagnostics = (): number => 1;
      mockEs2panda._getDiags = (): number => 1;
      env.lsp.convertDiagnosticsToUtf16 = (): void => {};
      env.lsp.markDiagnosticFile = (): void => {};

      const diags = env.lsp.getSyntacticDiagnostics(harFile);
      expect(diags).toBeDefined();
      expect(env.prepareCalls[0]).toMatchObject({ fileName: harFile, isChanged: 1 });
      expect(env.lsp.pendingInitialDiagnosticFiles.has(harFile)).toBe(false);

      // 2nd query on the same file must reuse the AST instead of recompiling again.
      env.prepareCalls.length = 0;
      const diagsSecond = env.lsp.getSyntacticDiagnostics(harFile);
      expect(diagsSecond).toBeDefined();
      expect(env.prepareCalls[0]).toMatchObject({ fileName: harFile, isChanged: 0 });
    } finally {
      decodeSpy.mockRestore();
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(env.tempDir, { recursive: true, force: true });
      fs.rmSync(baseDir, { recursive: true, force: true });
    }
  });

  test('withFileCacheForQuery destroys corrupted context if restoring active entry fails', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-switch-restore-fail-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ets');
    const harFile = path.join(baseDir, 'Har.ets');
    const env = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { Foo } from 'har';\n",
      'export class Foo {}\n'
    );

    try {
      const result = env.lsp.withFileCacheForQuery(harFile, () => {
        // Succeeds for harFile, then simulate failure when restoring entryFile.
        env.setPrepareReturnCode(-1);
        return 'queried';
      });
      expect(result).toBe('queried');
      expect(env.switchCalls.map((c) => c.configPath)).toEqual([harConfig, entryConfig]);
      expect(env.destroyCalls.length).toBe(1);
      expect(env.lsp.filesMap.size).toBe(0);
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(env.tempDir, { recursive: true, force: true });
      fs.rmSync(baseDir, { recursive: true, force: true });
    }
  });

  test('getNodeInfos reuses activeContext without creating a second Context', () => {
    const lsp = Object.create(Lsp.prototype) as unknown as TestLspInternals;
    const declDir = path.resolve('/mock/entry/decls');
    const entryFile = path.resolve('/mock/entry/Entry.ets');
    const declTarget = path.join(declDir, 'Sub.d.ets');
    const activeCtx: MockContext = { id: 'reused-ctx' };
    const nodeInfoCalls: Array<[MockContext, string, number]> = [];
    const globalAcc = asGlobalAccessor();
    const previousEs2panda = globalAcc._es2panda;
    const decodeSpy = jest.spyOn(NativePtrDecoder.prototype, 'decode').mockReturnValue([]);

    lsp.enablePerfMetric = false;
    lsp.pathConfig = { buildSdkPath: '' };
    lsp.defaultBuildConfig = { interopApiPath: '' };
    lsp.moduleInfos = {
      [path.resolve(entryFile)]: { packageName: 'entry', arktsConfigFile: '/mock/entry/arktsconfig.json' }
    };
    lsp.buildConfigs = {
      entry: { declgenOutDir: declDir }
    };
    lsp.filesMap = new Map();
    lsp.createContext = (): never => {
      throw new Error('createContext must not be called when activeContext is supplied');
    };
    globalAcc._es2panda = {
      _getNodeInfosByDefinitionData: (ctx: MockContext, fileName: string, start: number): number => {
        nodeInfoCalls.push([ctx, fileName, start]);
        return 1;
      },
      _ReleaseNativePointerArray: (): void => {}
    };

    try {
      const res = lsp.getNodeInfos(entryFile, declTarget, 12, activeCtx);
      expect(res).toEqual([]);
      expect(nodeInfoCalls).toEqual([[activeCtx, declTarget, 12]]);
    } finally {
      decodeSpy.mockRestore();
      globalAcc._es2panda = previousEs2panda;
    }
  });

  test('prepareFileCache rolls back ArkTsConfig when prepareFileCacheFromActiveContext throws', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-switch-throw-edit-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ets');
    const harFile = path.join(baseDir, 'Har.ets');
    const env = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { Foo } from 'har';\n",
      'export class Foo {}\n'
    );

    try {
      const pubApi = asGlobalAccessor()._es2pandaPublic as MockPublicApi;
      const normalPrepare = pubApi._IncrementalPrepareProgram;
      pubApi._IncrementalPrepareProgram = (
        context: MockContext,
        fileName: string,
        source: string,
        isChanged: number
      ): number => {
        if (fileName === harFile) {
          throw new Error('simulated native prepare throw');
        }
        return normalPrepare(context, fileName, source, isChanged);
      };
      expect(() => env.lsp.prepareFileCache(harFile, { newDoc: 'export class Boom {}\n' }, true, false)).toThrow(
        'simulated native prepare throw'
      );
      expect(env.switchCalls.map((c) => c.configPath)).toEqual([harConfig, entryConfig]);
      expect(env.destroyCalls).toEqual([]);
      expect(env.lsp.filesMap.get(entryFile)?.arktsConfigPath).toBe(entryConfig);
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(env.tempDir, { recursive: true, force: true });
      fs.rmSync(baseDir, { recursive: true, force: true });
    }
  });

  test('withFileCacheForQuery destroys corrupted context when restoreFileCacheForQuery throws', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-switch-restore-throw-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ets');
    const harFile = path.join(baseDir, 'Har.ets');
    const env = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { Foo } from 'har';\n",
      'export class Foo {}\n'
    );

    try {
      const pubApi = asGlobalAccessor()._es2pandaPublic as MockPublicApi;
      const normalPrepare = pubApi._IncrementalPrepareProgram;
      pubApi._IncrementalPrepareProgram = (context: MockContext, fileName: string, source: string, isChanged: number): number => {
        if (fileName === entryFile) {
          throw new Error('simulated restore throw');
        }
        return normalPrepare(context, fileName, source, isChanged);
      };
      expect(() => env.lsp.withFileCacheForQuery(harFile, () => 'queried')).toThrow('simulated restore throw');
      expect(env.switchCalls.map((c) => c.configPath)).toEqual([harConfig, entryConfig]);
      expect(env.destroyCalls.length).toBe(1);
      expect(env.lsp.filesMap.size).toBe(0);
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(env.tempDir, { recursive: true, force: true });
      fs.rmSync(baseDir, { recursive: true, force: true });
    }
  });

  test('withFileCacheForQuery upgrades active file config in-place without thrashing', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-switch-same-file-upgrade-'));
    const oldEntryConfig = path.join(baseDir, 'old_entry_arktsconfig.json');
    const newEntryConfig = path.join(baseDir, 'new_entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ets');
    const harFile = path.join(baseDir, 'Har.ets');
    const env = createCrossModuleLspForTest(
      entryFile,
      oldEntryConfig,
      harFile,
      harConfig,
      "import { Foo } from 'har';\n",
      'export class Foo {}\n'
    );

    try {
      fs.writeFileSync(newEntryConfig, '{"entry":2}', 'utf8');
      env.lsp.moduleInfos[path.resolve(entryFile)] = { packageName: 'entry', arktsConfigFile: newEntryConfig };

      const seenConfigs: string[] = [];
      const firstRes = env.lsp.withFileCacheForQuery(entryFile, (fc: MockFileCache) => {
        seenConfigs.push(fc.arktsConfigPath);
        return 'first';
      });
      expect(firstRes).toBe('first');
      expect(seenConfigs).toEqual([newEntryConfig]);
      expect(env.switchCalls.map((c) => c.configPath)).toEqual([newEntryConfig]);
      expect(env.prepareCalls.map((p) => [p.fileName, p.isChanged])).toEqual([[entryFile, 1]]);
      expect(env.lsp.filesMap.get(entryFile)?.arktsConfigPath).toBe(newEntryConfig);

      env.switchCalls.length = 0;
      env.prepareCalls.length = 0;
      const secondRes = env.lsp.withFileCacheForQuery(entryFile, (fc: MockFileCache) => {
        seenConfigs.push(fc.arktsConfigPath);
        return 'second';
      });
      expect(secondRes).toBe('second');
      expect(seenConfigs).toEqual([newEntryConfig, newEntryConfig]);
      expect(env.switchCalls).toEqual([]);
      expect(env.prepareCalls).toEqual([]);
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(env.tempDir, { recursive: true, force: true });
      fs.rmSync(baseDir, { recursive: true, force: true });
    }
  });

  test('prepareFileCache restores active file when proceedPreparedContext throws after native prepare', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-switch-proceed-throw-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ets');
    const harFile = path.join(baseDir, 'Har.ets');
    const env = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { Foo } from 'har';\n",
      'export class Foo {}\n'
    );

    try {
      env.lsp.proceedPreparedContext = (): void => {
        throw new Error('simulated proceed failure');
      };
      expect(() => env.lsp.prepareFileCache(harFile, { newDoc: 'export class Broken {}\n' }, true, false)).toThrow(
        'simulated proceed failure'
      );
      expect(env.switchCalls.map((c) => c.configPath)).toEqual([harConfig, entryConfig]);
      expect(env.prepareCalls.map((p) => [p.fileName, p.isChanged])).toEqual([
        [harFile, 1],
        [entryFile, 0]
      ]);
      expect(env.destroyCalls).toEqual([]);
      expect(Array.from(env.lsp.filesMap.keys())).toEqual([entryFile]);
      expect(env.lsp.filesMap.get(entryFile)?.arktsConfigPath).toBe(entryConfig);
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(env.tempDir, { recursive: true, force: true });
      fs.rmSync(baseDir, { recursive: true, force: true });
    }
  });

  test('prepareFileCache destroys active context if restore also fails after proceedPreparedContext throws', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-switch-proceed-destroy-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ets');
    const harFile = path.join(baseDir, 'Har.ets');
    const env = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { Foo } from 'har';\n",
      'export class Foo {}\n'
    );

    try {
      const pubApi = asGlobalAccessor()._es2pandaPublic as MockPublicApi;
      pubApi._IncrementalPrepareProgram = (context: MockContext, fileName: string, source: string, isChanged: number): number => {
        env.prepareCalls.push({ context, fileName, source, isChanged });
        return fileName === entryFile ? -1 : 0;
      };
      env.lsp.proceedPreparedContext = (): void => {
        throw new Error('simulated proceed failure');
      };
      expect(() => env.lsp.prepareFileCache(harFile, { newDoc: 'export class Broken {}\n' }, true, false)).toThrow(
        'simulated proceed failure'
      );
      expect(env.switchCalls.map((c) => c.configPath)).toEqual([harConfig, entryConfig]);
      expect(env.destroyCalls.length).toBe(1);
      expect(env.lsp.filesMap.size).toBe(0);
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(env.tempDir, { recursive: true, force: true });
      fs.rmSync(baseDir, { recursive: true, force: true });
    }
  });

  test('withFileCacheForQuery destroys corrupted context when restore throws after native prepare mutation', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-switch-restore-proceed-throw-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ets');
    const harFile = path.join(baseDir, 'Har.ets');
    const env = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { Foo } from 'har';\n",
      'export class Foo {}\n'
    );

    try {
      let harPrepared = false;
      env.lsp.proceedPreparedContext = (): void => {
        if (harPrepared) {
          throw new Error('simulated proceed failure during restore');
        }
      };
      const pubApi = asGlobalAccessor()._es2pandaPublic as MockPublicApi;
      pubApi._IncrementalPrepareProgram = (
        context: MockContext,
        fileName: string,
        source: string,
        isChanged: number
      ): number => {
        env.prepareCalls.push({ context, fileName, source, isChanged });
        if (fileName === harFile) {
          harPrepared = true;
        }
        return 0;
      };

      expect(() => env.lsp.withFileCacheForQuery(harFile, () => 'queried')).toThrow(
        'simulated proceed failure during restore'
      );
      expect(env.destroyCalls.length).toBe(1);
      expect(env.lsp.filesMap.size).toBe(0);
      expect(env.lsp.compiledFileHashes.size).toBe(0);
      expect(env.lsp.compiledFileConfigs.size).toBe(0);
      expect(env.lsp.loadedArkTsConfigs.size).toBe(0);
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(env.tempDir, { recursive: true, force: true });
      fs.rmSync(baseDir, { recursive: true, force: true });
    }
  });

  test('withFileCacheForQuery destroys corrupted context when prepare mutates and restore fails', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-switch-prepare-mutated-restore-fail-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ets');
    const harFile = path.join(baseDir, 'Har.ets');
    const env = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { Foo } from 'har';\n",
      'export class Foo {}\n'
    );

    try {
      const pubApi = asGlobalAccessor()._es2pandaPublic as MockPublicApi;
      pubApi._IncrementalPrepareProgram = (
        context: MockContext,
        fileName: string,
        source: string,
        isChanged: number
      ): number => {
        env.prepareCalls.push({ context, fileName, source, isChanged });
        return fileName === entryFile ? -1 : 0;
      };
      env.lsp.proceedPreparedContext = (): void => {
        throw new Error('simulated proceed failure during query prepare');
      };

      expect(() => env.lsp.withFileCacheForQuery(harFile, () => 'queried')).toThrow(
        'simulated proceed failure during query prepare'
      );
      expect(env.destroyCalls.length).toBe(1);
      expect(env.lsp.filesMap.size).toBe(0);
      expect(env.lsp.compiledFileHashes.size).toBe(0);
      expect(env.lsp.compiledFileConfigs.size).toBe(0);
      expect(env.lsp.loadedArkTsConfigs.size).toBe(0);
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(env.tempDir, { recursive: true, force: true });
      fs.rmSync(baseDir, { recursive: true, force: true });
    }
  });

  test('getNodeInfos does not reuse unrelated .ets filesMap context for global-index .d.ets reference', () => {
    const lsp = Object.create(Lsp.prototype) as unknown as TestLspInternals;
    const declDir = path.resolve('/mock/entry/decls');
    const entryFile = path.resolve('/mock/entry/Entry.ets');
    const declTarget = path.join(declDir, 'Sub.d.ets');
    const nodeInfoCalls: Array<[MockContext, string, number]> = [];
    const createdFor: string[] = [];
    const destroyed: Array<[MockConfig, MockContext]> = [];
    const globalAcc = asGlobalAccessor();
    const previousEs2panda = globalAcc._es2panda;
    const decodeSpy = jest.spyOn(NativePtrDecoder.prototype, 'decode').mockReturnValue([]);

    lsp.enablePerfMetric = false;
    lsp.pathConfig = { buildSdkPath: '' };
    lsp.defaultBuildConfig = { interopApiPath: '' };
    lsp.moduleInfos = { [entryFile]: { packageName: 'entry', arktsConfigFile: '/mock/entry/arktsconfig.json' } };
    lsp.buildConfigs = { entry: { declgenOutDir: declDir } };
    lsp.filesMap = new Map([
      [entryFile, {
        fileContent: 'export class E {}\n',
        fileConfig: { peer: 'entry-cfg' },
        fileContext: { id: 'entry-ctx' },
        fileHash: 'h',
        arktsConfigPath: '/mock/entry/arktsconfig.json'
      }]
    ]);
    const declPair: [MockConfig, MockContext] = [{ peer: 'decl-cfg' }, { id: 'decl-ctx' }];
    lsp.createContext = (fileName?: string): [MockConfig, MockContext] => {
      createdFor.push(fileName ?? '');
      return declPair;
    };
    lsp.destroyContext = (cfg: MockConfig, ctx: MockContext): void => {
      destroyed.push([cfg, ctx]);
    };
    globalAcc._es2panda = {
      _getNodeInfosByDefinitionData: (ctx: MockContext, fileName: string, start: number): number => {
        nodeInfoCalls.push([ctx, fileName, start]);
        return 1;
      },
      _ReleaseNativePointerArray: (): void => {}
    };

    try {
      expect(lsp.getNodeInfos(entryFile, declTarget, 24)).toEqual([]);
      expect(createdFor).toEqual([declTarget]);
      expect(nodeInfoCalls).toEqual([[declPair[1], declTarget, 24]]);
      expect(destroyed).toEqual([declPair]);
    } finally {
      decodeSpy.mockRestore();
      globalAcc._es2panda = previousEs2panda;
    }
  });

  test('withFileCacheForQuery destroys corrupted context when switching ArkTsConfig back fails during restore', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-switch-restore-cfg-fail-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ets');
    const harFile = path.join(baseDir, 'Har.ets');
    const env = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { Foo } from 'har';\n",
      'export class Foo {}\n'
    );

    try {
      const pubApi = asGlobalAccessor()._es2pandaPublic as MockPublicApi;
      pubApi._SwitchArkTsConfig = (context: MockContext, configPath: string): number => {
        env.switchCalls.push({ context, configPath });
        return configPath === entryConfig ? -1 : 0;
      };

      const result = env.lsp.withFileCacheForQuery(harFile, () => 'queried');
      expect(result).toBe('queried');
      expect(env.switchCalls.map((c) => c.configPath)).toEqual([harConfig, entryConfig]);
      expect(env.prepareCalls.map((p) => p.fileName)).toEqual([harFile]);
      expect(env.destroyCalls.length).toBe(1);
      expect(env.lsp.filesMap.size).toBe(0);
      expect(env.lsp.compiledFileHashes.size).toBe(0);
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(env.tempDir, { recursive: true, force: true });
      fs.rmSync(baseDir, { recursive: true, force: true });
    }
  });

  test('rollbackSwitchedActiveCache destroys corrupted context when switching ArkTsConfig back fails', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-switch-rollback-cfg-fail-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ets');
    const harFile = path.join(baseDir, 'Har.ets');
    const env = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { Foo } from 'har';\n",
      'export class Foo {}\n'
    );

    try {
      const pubApi = asGlobalAccessor()._es2pandaPublic as MockPublicApi;
      pubApi._SwitchArkTsConfig = (context: MockContext, configPath: string): number => {
        env.switchCalls.push({ context, configPath });
        return configPath === entryConfig ? -1 : 0;
      };
      env.setPrepareReturnCode(-1);

      const failed = env.lsp.prepareFileCache(harFile, { newDoc: 'export class Broken {}\n' }, true, false);
      expect(failed).toBeUndefined();
      expect(env.switchCalls.map((c) => c.configPath)).toEqual([harConfig, entryConfig]);
      expect(env.destroyCalls.length).toBe(1);
      expect(env.lsp.filesMap.size).toBe(0);
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(env.tempDir, { recursive: true, force: true });
      fs.rmSync(baseDir, { recursive: true, force: true });
    }
  });

  test('withFileCacheForQuery destroys corrupted context when same-config restore throws after native mutation', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-same-cfg-restore-throw-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ets');
    const entryFile2 = path.join(baseDir, 'Entry2.ets');
    const harFile = path.join(baseDir, 'Har.ets');
    const entry2Source = 'export class Entry2 {}\n';
    const env = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { Foo } from 'har';\n",
      'export class Foo {}\n'
    );

    try {
      fs.writeFileSync(entryFile2, entry2Source, 'utf8');
      env.lsp.moduleInfos[path.resolve(entryFile2)] = { packageName: 'entry', arktsConfigFile: entryConfig };
      const origGetFileSource = env.lsp.getFileSource;
      env.lsp.getFileSource = (filePath: string): string => {
        return filePath === entryFile2 ? entry2Source : origGetFileSource(filePath);
      };

      let entry2Prepared = false;
      const pubApi = asGlobalAccessor()._es2pandaPublic as MockPublicApi;
      pubApi._IncrementalPrepareProgram = (
        context: MockContext,
        fileName: string,
        source: string,
        isChanged: number
      ): number => {
        env.prepareCalls.push({ context, fileName, source, isChanged });
        if (fileName === entryFile2) {
          entry2Prepared = true;
        }
        return 0;
      };
      env.lsp.proceedPreparedContext = (): void => {
        if (entry2Prepared) {
          throw new Error('simulated same-config restore proceed throw');
        }
      };

      expect(() => env.lsp.withFileCacheForQuery(entryFile2, () => 'queried')).toThrow(
        'simulated same-config restore proceed throw'
      );
      expect(env.switchCalls).toEqual([]);
      expect(env.destroyCalls.length).toBe(1);
      expect(env.lsp.filesMap.size).toBe(0);
      expect(env.lsp.compiledFileHashes.size).toBe(0);
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(env.tempDir, { recursive: true, force: true });
      fs.rmSync(baseDir, { recursive: true, force: true });
    }
  });

  test('getReferencesFromFileCache reuses activeContext and deduplicates per-file temp Contexts across decl refs', () => {
    const lsp = Object.create(Lsp.prototype) as unknown as TestLspInternals;
    const declDir = path.resolve('/mock/entry/decls');
    const entryFile = path.resolve('/mock/entry/Entry.ets');
    const loadedDecl = path.join(declDir, 'Loaded.d.ets');
    const unloadedDecl = path.join(declDir, 'Unloaded.d.ets');
    const activeCtx: MockContext = { id: 'active-entry-ctx' };
    const declPair: [MockConfig, MockContext] = [{ peer: 'decl-cfg' }, { id: 'unloaded-decl-ctx' }];
    const entrySource = 'export function foo(): void {}\nfoo();\n';
    const loadedDeclSource = 'export declare function foo(): void;\n';
    const unloadedDeclSource = 'import { foo } from "./Loaded";\nfoo(); foo();\n';

    const createdFor: string[] = [];
    const destroyed: Array<[MockConfig, MockContext]> = [];
    const nodeInfoCalls: Array<[MockContext, string, number]> = [];
    const globalAcc = asGlobalAccessor();
    const previousEs2panda = globalAcc._es2panda;
    const unpackSpy = jest.spyOn(privateUtils, 'unpackString').mockImplementation((peer) => String(peer));
    const decodeSpy = jest.spyOn(NativePtrDecoder.prototype, 'decode').mockImplementation((peer): number[] => {
      if (Number(peer) === 101) {
        return [201, 202, 203];
      }
      if (Number(peer) === 301) {
        return [401];
      }
      return [];
    });

    const refMeta = new Map<number, { fileName: string; start: number; length: number }>([
      [201, { fileName: loadedDecl, start: 24, length: 3 }],
      [202, { fileName: unloadedDecl, start: 34, length: 3 }],
      [203, { fileName: unloadedDecl, start: 41, length: 3 }]
    ]);

    lsp.enablePerfMetric = false;
    lsp.pathConfig = { buildSdkPath: '' };
    lsp.defaultBuildConfig = { interopApiPath: '' };
    lsp.moduleInfos = { [entryFile]: { packageName: 'entry', arktsConfigFile: '/mock/entry/arktsconfig.json' } };
    lsp.buildConfigs = { entry: { declgenOutDir: declDir } };
    lsp.filesMap = new Map([
      [
        entryFile,
        {
          fileContent: entrySource,
          fileConfig: { peer: 'entry-cfg' },
          fileContext: activeCtx,
          fileHash: 'h',
          arktsConfigPath: '/mock/entry/arktsconfig.json'
        }
      ]
    ]);
    lsp.withFileCacheForQuery = <T>(_fn: string, query: (fc: MockFileCache) => T | undefined): T | undefined => {
      return query(lsp.filesMap.get(entryFile)!);
    };
    lsp.getFileSource = (filePath: string): string => {
      return filePath === loadedDecl ? loadedDeclSource : unloadedDeclSource;
    };
    lsp.createContext = (fileName?: string): [MockConfig, MockContext] => {
      createdFor.push(fileName ?? '');
      return declPair;
    };
    lsp.destroyContext = (cfg: MockConfig, ctx: MockContext): void => {
      destroyed.push([cfg, ctx]);
    };
    globalAcc._es2panda = {
      _getReferencesAtPositionFromIndex: (): number => 100,
      _getReferenceInfos: (): number => 101,
      _getReferenceFileName: (peer: number): string => refMeta.get(peer)!.fileName,
      _getReferenceStart: (peer: number): number => refMeta.get(peer)!.start,
      _getReferenceLength: (peer: number): number => refMeta.get(peer)!.length,
      _getNodeInfosByDefinitionData: (ctx: MockContext, fileName: string, start: number): number => {
        nodeInfoCalls.push([ctx, fileName, start]);
        if (ctx === activeCtx && fileName === loadedDecl) {
          return 301;
        }
        if (ctx === declPair[1] && fileName === unloadedDecl) {
          return 301;
        }
        return 0;
      },
      _getNameByNodeInfo: (): string => 'foo',
      _getKindByNodeInfo: (): string => 'IDENTIFIER',
      _getParamNumberByNodeInfo: (): number => -1,
      _ReleaseNativePointerArray: (): void => {}
    };

    try {
      const refs = lsp.getReferencesFromFileCache(entryFile, 16);
      expect(refs).toBeDefined();
      expect(refs!.length).toBe(3);
      expect(refs!.every((ref) => ref.nodeInfos !== undefined && ref.nodeInfos.length === 1)).toBe(true);
      expect(createdFor).toEqual([unloadedDecl]);
      expect(destroyed).toEqual([declPair]);
      expect(nodeInfoCalls).toEqual([
        [activeCtx, loadedDecl, 24],
        [activeCtx, unloadedDecl, 34],
        [declPair[1], unloadedDecl, 34],
        [declPair[1], unloadedDecl, 41]
      ]);
    } finally {
      decodeSpy.mockRestore();
      unpackSpy.mockRestore();
      globalAcc._es2panda = previousEs2panda;
    }
  });

  test('findRenameLocationsFromFileCache reuses activeContext and deduplicates temp Contexts per decl file', () => {
    const lsp = Object.create(Lsp.prototype) as unknown as TestLspInternals;
    const declDir = path.resolve('/mock/entry/decls');
    const entryFile = path.resolve('/mock/entry/Entry.ets');
    const loadedDecl = path.join(declDir, 'Loaded.d.ets');
    const unloadedDecl = path.join(declDir, 'Unloaded.d.ets');
    const activeCtx: MockContext = { id: 'active-entry-ctx' };
    const declPair: [MockConfig, MockContext] = [{ peer: 'decl-cfg' }, { id: 'unloaded-decl-ctx' }];
    const entrySource = 'export function foo(): void {}\nfoo();\n';
    const loadedDeclSource = 'export declare function foo(): void;\n';
    const unloadedDeclSource = 'import { foo } from "./Loaded";\nfoo(); foo();\n';

    const createdFor: string[] = [];
    const destroyed: Array<[MockConfig, MockContext]> = [];
    const nodeInfoCalls: Array<[MockContext, string, number]> = [];
    const globalAcc = asGlobalAccessor();
    const previousEs2panda = globalAcc._es2panda;
    const unpackSpy = jest.spyOn(privateUtils, 'unpackString').mockImplementation((peer) => String(peer));
    const decodeSpy = jest.spyOn(NativePtrDecoder.prototype, 'decode').mockImplementation((peer): number[] => {
      if (Number(peer) === 110) {
        return [211, 212, 213];
      }
      if (Number(peer) === 301) {
        return [401];
      }
      return [];
    });

    const locMeta = new Map<number, { fileName: string; start: number; end: number; line: number }>([
      [211, { fileName: loadedDecl, start: 24, end: 27, line: 1 }],
      [212, { fileName: unloadedDecl, start: 34, end: 37, line: 2 }],
      [213, { fileName: unloadedDecl, start: 41, end: 44, line: 2 }]
    ]);

    lsp.enablePerfMetric = false;
    lsp.pathConfig = { buildSdkPath: '' };
    lsp.defaultBuildConfig = { interopApiPath: '' };
    lsp.moduleInfos = { [entryFile]: { packageName: 'entry', arktsConfigFile: '/mock/entry/arktsconfig.json' } };
    lsp.buildConfigs = { entry: { declgenOutDir: declDir } };
    lsp.filesMap = new Map([
      [
        entryFile,
        {
          fileContent: entrySource,
          fileConfig: { peer: 'entry-cfg' },
          fileContext: activeCtx,
          fileHash: 'h',
          arktsConfigPath: '/mock/entry/arktsconfig.json'
        }
      ]
    ]);
    lsp.withFileCacheForQuery = <T>(_fn: string, query: (fc: MockFileCache) => T | undefined): T | undefined => {
      return query(lsp.filesMap.get(entryFile)!);
    };
    lsp.getFileSource = (filePath: string): string => {
      return filePath === loadedDecl ? loadedDeclSource : unloadedDeclSource;
    };
    lsp.createContext = (fileName?: string): [MockConfig, MockContext] => {
      createdFor.push(fileName ?? '');
      return declPair;
    };
    lsp.destroyContext = (cfg: MockConfig, ctx: MockContext): void => {
      destroyed.push([cfg, ctx]);
    };
    globalAcc._es2panda = {
      _findRenameLocationsFromIndex: (): number => 110,
      _getRenameLocationFileName: (peer: number): string => locMeta.get(peer)!.fileName,
      _getRenameLocationStart: (peer: number): number => locMeta.get(peer)!.start,
      _getRenameLocationEnd: (peer: number): number => locMeta.get(peer)!.end,
      _getRenameLocationLine: (peer: number): number => locMeta.get(peer)!.line,
      _renameLocationHasPrefixText: (): boolean => false,
      _renameLocationHasSuffixText: (): boolean => false,
      _getNodeInfosByDefinitionData: (ctx: MockContext, fileName: string, start: number): number => {
        nodeInfoCalls.push([ctx, fileName, start]);
        if (ctx === activeCtx && fileName === loadedDecl) {
          return 301;
        }
        if (ctx === declPair[1] && fileName === unloadedDecl) {
          return 301;
        }
        return 0;
      },
      _getNameByNodeInfo: (): string => 'foo',
      _getKindByNodeInfo: (): string => 'IDENTIFIER',
      _getParamNumberByNodeInfo: (): number => -1,
      _ReleaseNativePointerArray: (): void => {}
    };

    try {
      const locs = lsp.findRenameLocationsFromFileCache(entryFile, 16);
      expect(locs).toBeDefined();
      expect(locs!.length).toBe(3);
      expect(locs!.every((loc) => loc.nodeInfos !== undefined && loc.nodeInfos.length === 1)).toBe(true);
      expect(createdFor).toEqual([unloadedDecl]);
      expect(destroyed).toEqual([declPair]);
      expect(nodeInfoCalls).toEqual([
        [activeCtx, loadedDecl, 24],
        [activeCtx, unloadedDecl, 34],
        [declPair[1], unloadedDecl, 34],
        [declPair[1], unloadedDecl, 41]
      ]);
    } finally {
      decodeSpy.mockRestore();
      unpackSpy.mockRestore();
      globalAcc._es2panda = previousEs2panda;
    }
  });

  test('getAtPositionByNodeInfos falls back to temporary context for in-memory source missing on disk', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-nodeinfo-memonly-'));
    const diskSource = path.join(baseDir, 'OnDisk.ets');
    const missingSource = path.join(baseDir, 'MemoryOnly.ets');
    const diskDecl = path.join(baseDir, 'OnDisk.d.ets');
    const missingDecl = path.join(baseDir, 'MemoryOnly.d.ets');
    fs.writeFileSync(diskSource, 'export class A {}\n', 'utf8');

    const lsp = Object.create(Lsp.prototype) as unknown as TestLspInternals;
    const cachedCtx: MockContext = { id: 'cached-ctx' };
    const tempPair: [MockConfig, MockContext] = [{ peer: 'temp-cfg' }, { id: 'temp-ctx' }];
    const withCacheFiles: string[] = [];
    const createdFor: string[] = [];
    const destroyed: Array<[MockConfig, MockContext]> = [];
    const queryContexts: MockContext[] = [];
    const globalAcc = asGlobalAccessor();
    const previousEs2panda = globalAcc._es2panda;

    lsp.declFileMap = {
      [diskDecl]: diskSource,
      [missingDecl]: missingSource
    };
    lsp.filesMap = new Map([
      [
        diskSource,
        {
          fileContent: 'export class A {}\n',
          fileConfig: { peer: 'cached-cfg' },
          fileContext: cachedCtx,
          fileHash: 'h',
          arktsConfigPath: path.join(baseDir, 'arktsconfig.json')
        }
      ]
    ]);
    lsp.withFileCacheForQuery = <T>(fileName: string, query: (fc: MockFileCache) => T | undefined): T | undefined => {
      withCacheFiles.push(fileName);
      return query(lsp.filesMap.get(fileName)!);
    };
    lsp.createContext = (fileName?: string): [MockConfig, MockContext] => {
      createdFor.push(fileName ?? '');
      return tempPair;
    };
    lsp.destroyContext = (cfg: MockConfig, ctx: MockContext): void => {
      destroyed.push([cfg, ctx]);
    };
    globalAcc._es2panda = {
      _CreateNodeInfoPtr: (): number => 501,
      _getDefinitionDataFromNode: (ctx: MockContext): number => {
        queryContexts.push(ctx);
        return 601;
      },
      _GetStartFromDef: (): number => 13,
      _getLengthFromDef: (): number => 1
    };

    try {
      const nodeInfos: NodeInfo[] = [{ name: 'A', kind: AstNodeType.IDENTIFIER }];
      const memResult = lsp.getAtPositionByNodeInfos(missingDecl, nodeInfos, 'definition');
      expect(memResult).toBeDefined();
      expect(withCacheFiles).toEqual([]);
      expect(createdFor).toEqual([missingSource]);
      expect(destroyed).toEqual([tempPair]);
      expect(queryContexts).toEqual([tempPair[1]]);

      const diskResult = lsp.getAtPositionByNodeInfos(diskDecl, nodeInfos, 'definition');
      expect(diskResult).toBeDefined();
      expect(withCacheFiles).toEqual([diskSource]);
      expect(createdFor).toEqual([missingSource]);
      expect(queryContexts).toEqual([tempPair[1], cachedCtx]);
    } finally {
      globalAcc._es2panda = previousEs2panda;
      fs.rmSync(baseDir, { recursive: true, force: true });
    }
  });

  test('closing a cross-module tab via deleteFromFilesMap preserves the shared active context', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-close-preserve-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ets');
    const harFile = path.join(baseDir, 'Har.ets');
    const entrySource = "import { H } from 'har';\n";
    const harSource = 'export class H { v: int = 1; }\n';
    const env = createCrossModuleLspForTest(entryFile, entryConfig, harFile, harConfig, entrySource, harSource);
    const originalContext = env.lsp.filesMap.get(entryFile)!.fileContext;

    try {
      env.lsp.modifyFilesMap(harFile, { newDoc: harSource });
      env.lsp.deleteFromFilesMap(harFile);
      env.lsp.modifyFilesMap(entryFile, { newDoc: entrySource });

      expect(env.destroyCalls).toEqual([]);
      expect(env.tempQueryCalls).toEqual([]);
      expect(env.switchCalls.map((call) => call.configPath)).toEqual([harConfig, entryConfig]);
      expect(env.lsp.filesMap.get(entryFile)?.fileContext).toBe(originalContext);
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(baseDir, { recursive: true, force: true });
      fs.rmSync(env.tempDir, { recursive: true, force: true });
    }
  });

  test('closing a tab with unsaved edits discards stale AST and recompiles from disk without destroying context', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-close-unsaved-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ets');
    const harFile = path.join(baseDir, 'Har.ets');
    const diskHarSource = 'export class H { v: int = 1; }\n';
    const unsavedHarSource = 'export class H { v: int = 999; }\n';
    const env = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { H } from 'har';\n",
      diskHarSource
    );

    try {
      env.lsp.modifyFilesMap(harFile, { newDoc: unsavedHarSource });
      env.lsp.deleteFromFilesMap(harFile);

      expect(env.destroyCalls).toEqual([]);
      expect(env.lsp.inMemoryFileContents.has(harFile)).toBe(false);
      expect(env.deleteProgramCalls.some((call) => call.fileName === harFile)).toBe(true);
      expect(env.lsp.filesMap.get(harFile)?.fileContent).toBe(diskHarSource);
      expect(env.lsp.filesMap.get(harFile)?.fileHash).toBe('');

      const querySource = env.lsp.withFileCacheForQuery(harFile, (fc) => fc.fileContent);
      expect(querySource).toBe(diskHarSource);
      expect(env.prepareCalls.some((call) => call.fileName === harFile && call.source === diskHarSource)).toBe(true);
      expect(env.lsp.filesMap.get(harFile)?.fileHash).toBe(env.lsp.computeContentHash(diskHarSource));
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(baseDir, { recursive: true, force: true });
      fs.rmSync(env.tempDir, { recursive: true, force: true });
    }
  });

  test('closing a deleted file via deleteFromFilesMap still destroys the active context', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-close-deleted-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ets');
    const harFile = path.join(baseDir, 'Har.ets');
    const harSource = 'export class H { v: int = 1; }\n';
    const env = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { H } from 'har';\n",
      harSource
    );

    try {
      env.lsp.modifyFilesMap(harFile, { newDoc: harSource });
      fs.unlinkSync(harFile);
      env.lsp.deleteFromFilesMap(harFile);

      expect(env.destroyCalls.length).toBe(1);
      expect(env.lsp.filesMap.size).toBe(0);
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(baseDir, { recursive: true, force: true });
      fs.rmSync(env.tempDir, { recursive: true, force: true });
    }
  });

  test('switchContextArkTsConfig enforces per-context cache cap without blocking already-loaded configs', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-switch-cap-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ets');
    const harFile = path.join(baseDir, 'Har.ets');
    const env = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { H } from 'har';\n",
      'export class H {}\n'
    );

    try {
      for (let i = 1; i < 32; ++i) {
        env.lsp.loadedArkTsConfigs!.add(env.lsp.normalizePathForComparison(path.join(baseDir, `mod_${i}_arktsconfig.json`)));
      }
      expect(env.lsp.loadedArkTsConfigs!.size).toBe(32);

      env.lsp.withFileCacheForQuery(harFile, (fc) => fc.fileContent);
      expect(env.switchCalls).toEqual([]);
      expect(env.tempQueryCalls).toEqual([harFile]);

      const activeContext = env.lsp.filesMap.get(entryFile)!.fileContext;
      expect(env.lsp.switchContextArkTsConfig(activeContext, entryConfig)).toBe(true);
      expect(env.switchCalls.map((call) => call.configPath)).toEqual([entryConfig]);
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(baseDir, { recursive: true, force: true });
      fs.rmSync(env.tempDir, { recursive: true, force: true });
    }
  });

  test('switchContextArkTsConfig falls back when target module binds same virtual dependency key differently', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-decl-conflict-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ets');
    const harFile = path.join(baseDir, 'Har.ets');
    const env = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { H } from 'har';\n",
      'export class H {}\n'
    );

    try {
      const declA = path.join(baseDir, 'v1', 'api.d.ets');
      const declB = path.join(baseDir, 'v2', 'api.d.ets');
      fs.writeFileSync(entryConfig, JSON.stringify({ compilerOptions: { dependencies: { 'shared/api': { path: declA } } } }));
      fs.writeFileSync(harConfig, JSON.stringify({ compilerOptions: { dependencies: { 'shared/api': { path: declB } } } }));
      env.lsp.loadedDeclBindings!.set('shared/api', env.lsp.normalizePathForComparison(declA));

      env.lsp.withFileCacheForQuery(harFile, (fc) => fc.fileContent);
      expect(env.switchCalls).toEqual([]);
      expect(env.tempQueryCalls).toEqual([harFile]);
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(baseDir, { recursive: true, force: true });
      fs.rmSync(env.tempDir, { recursive: true, force: true });
    }
  });

  test('high cross-module switch count shortens adaptive idle recycle delay and resets on context clear', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-switch-recycle-delay-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ets');
    const harFile = path.join(baseDir, 'Har.ets');
    const env = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { H } from 'har';\n",
      'export class H {}\n'
    );

    try {
      const activeContext = env.lsp.filesMap.get(entryFile)!.fileContext;
      expect(env.lsp.getAdaptiveRecycleDelay()).toBe(Lsp.idleRecycleDelayMs);

      for (let i = 0; i < Lsp.highSwitchCountRecycleThreshold; ++i) {
        const targetCfg = i % 2 === 0 ? harConfig : entryConfig;
        expect(env.lsp.switchContextArkTsConfig(activeContext, targetCfg)).toBe(true);
      }
      expect(env.lsp.configSwitchCount).toBe(Lsp.highSwitchCountRecycleThreshold);
      expect(env.lsp.getAdaptiveRecycleDelay()).toBe(Lsp.highMemoryRecycleDelayMs);

      env.lsp.clearActiveContextState();
      expect(env.lsp.configSwitchCount).toBe(0);
      expect(env.lsp.getAdaptiveRecycleDelay()).toBe(Lsp.idleRecycleDelayMs);
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(baseDir, { recursive: true, force: true });
      fs.rmSync(env.tempDir, { recursive: true, force: true });
    }
  });

  test('switchContextArkTsConfig fails closed when target config cannot be parsed under loaded decl bindings', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-decl-parse-fail-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ets');
    const harFile = path.join(baseDir, 'Har.ets');
    const env = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { H } from 'har';\n",
      'export class H {}\n'
    );

    try {
      const declA = path.join(baseDir, 'v1', 'api.d.ets');
      env.lsp.loadedDeclBindings!.set('shared/api', env.lsp.normalizePathForComparison(declA));
      fs.writeFileSync(harConfig, '{invalid json');

      env.lsp.withFileCacheForQuery(harFile, (fc) => fc.fileContent);
      expect(env.switchCalls).toEqual([]);
      expect(env.tempQueryCalls).toEqual([harFile]);
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(baseDir, { recursive: true, force: true });
      fs.rmSync(env.tempDir, { recursive: true, force: true });
    }
  });

  test('opening an unchanged static .d.ats passes isChanged=0 and editing it passes isChanged=1', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-static-decl-reuse-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ats');
    const harFile = path.join(baseDir, 'Har.ats');
    const staticDeclFile = path.join(baseDir, 'fake.base.d.ats');
    const declSource = 'export declare class BaseError {}\n';
    fs.writeFileSync(staticDeclFile, declSource);
    const env = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { H } from 'har';\n",
      'export class H {}\n'
    );

    try {
      expect(env.lsp.compiledFileHashes.has(staticDeclFile)).toBe(false);
      env.lsp.prepareFileCache(staticDeclFile, { newDoc: declSource }, false, false);
      expect(env.prepareCalls.map((p) => [p.fileName, p.isChanged])).toEqual([[staticDeclFile, 0]]);
      expect(env.lsp.pendingInvalidationRoots.size).toBe(0);

      env.prepareCalls.length = 0;
      const editedDecl = 'export declare class BaseError { code: int; }\n';
      env.lsp.prepareFileCache(staticDeclFile, { newDoc: editedDecl }, false, false);
      expect(env.prepareCalls.map((p) => [p.fileName, p.isChanged])).toEqual([[staticDeclFile, 1]]);
      expect(env.lsp.pendingInvalidationRoots.has(staticDeclFile)).toBe(true);
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(baseDir, { recursive: true, force: true });
      fs.rmSync(env.tempDir, { recursive: true, force: true });
    }
  });

  test('shared static .d.ats does not trigger configMismatch recompile across module switches', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-shared-static-decl-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ats');
    const harFile = path.join(baseDir, 'Har.ats');
    const staticDeclFile = path.join(baseDir, 'shared.base.d.ats');
    const declSource = 'export declare class SharedBase {}\n';
    const harSource = 'export class H {}\n';
    fs.writeFileSync(staticDeclFile, declSource);
    const env = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { H } from 'har';\n",
      harSource
    );

    try {
      env.lsp.prepareFileCache(staticDeclFile, { newDoc: declSource }, false, false);
      expect(env.prepareCalls.map((p) => [p.fileName, p.isChanged])).toEqual([[staticDeclFile, 0]]);
      expect(env.lsp.compiledFileConfigs?.has(staticDeclFile)).toBe(false);

      env.prepareCalls.length = 0;
      env.lsp.prepareFileCache(harFile, { newDoc: harSource }, true, false);
      env.prepareCalls.length = 0;

      env.lsp.prepareFileCache(staticDeclFile, { newDoc: declSource }, false, false);
      expect(env.prepareCalls.map((p) => [p.fileName, p.isChanged])).toEqual([[staticDeclFile, 0]]);
      expect(env.lsp.compiledFileConfigs?.has(staticDeclFile)).toBe(false);
      expect(env.lsp.pendingInvalidationRoots.size).toBe(0);

      env.prepareCalls.length = 0;
      const editedDecl = 'export declare class SharedBase { id: int; }\n';
      env.lsp.prepareFileCache(staticDeclFile, { newDoc: editedDecl }, false, false);
      expect(env.prepareCalls.map((p) => [p.fileName, p.isChanged])).toEqual([[staticDeclFile, 1]]);
      expect(env.lsp.pendingInvalidationRoots.has(staticDeclFile)).toBe(true);
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(baseDir, { recursive: true, force: true });
      fs.rmSync(env.tempDir, { recursive: true, force: true });
    }
  });

  test('project-local .d.ats owned by a module is fully checked on first open', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-local-decl-'));
    const entryConfig = path.join(baseDir, 'entry_arktsconfig.json');
    const harConfig = path.join(baseDir, 'har_arktsconfig.json');
    const entryFile = path.join(baseDir, 'Entry.ats');
    const harFile = path.join(baseDir, 'Har.ats');
    const localDeclFile = path.join(baseDir, 'local.types.d.ats');
    const declSource = 'export declare class LocalType {}\n';
    fs.writeFileSync(localDeclFile, declSource);
    const env = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { H } from 'har';\n",
      'export class H {}\n'
    );
    env.lsp.moduleInfos[path.resolve(localDeclFile)] = { packageName: 'entry', arktsConfigFile: entryConfig };

    try {
      env.lsp.prepareFileCache(localDeclFile, { newDoc: declSource }, false, false);
      expect(env.prepareCalls.map((p) => [p.fileName, p.isChanged])).toEqual([[localDeclFile, 1]]);
      expect(env.lsp.compiledFileConfigs?.get(localDeclFile)).toBe(entryConfig);
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(baseDir, { recursive: true, force: true });
      fs.rmSync(env.tempDir, { recursive: true, force: true });
    }
  });

  test('unregistered .d.ats inside moduleRootPath is not treated as shared static decl', () => {
    const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-mod-root-decl-'));
    const entryDir = path.join(baseDir, 'entry');
    const entryConfig = path.join(entryDir, 'arktsconfig.json');
    const harConfig = path.join(baseDir, 'har', 'arktsconfig.json');
    const entryFile = path.join(entryDir, 'Entry.ats');
    const harFile = path.join(baseDir, 'har', 'Har.ats');
    const extraDeclFile = path.join(entryDir, 'ohosTest', 'extra.d.ats');
    const declSource = 'export declare class ExtraTestType {}\n';
    fs.mkdirSync(path.dirname(extraDeclFile), { recursive: true });
    fs.mkdirSync(path.dirname(harConfig), { recursive: true });
    fs.writeFileSync(extraDeclFile, declSource);
    const env = createCrossModuleLspForTest(
      entryFile,
      entryConfig,
      harFile,
      harConfig,
      "import { H } from 'har';\n",
      'export class H {}\n'
    );
    env.lsp.moduleInfos[path.resolve(entryFile)].moduleRootPath = entryDir;

    try {
      env.lsp.prepareFileCache(extraDeclFile, { newDoc: declSource }, false, false);
      expect(env.prepareCalls.map((p) => [p.fileName, p.isChanged])).toEqual([[extraDeclFile, 1]]);
      expect(env.lsp.compiledFileConfigs?.get(extraDeclFile)).toBe(entryConfig);
    } finally {
      asGlobalAccessor()._es2pandaPublic = env.previousPublicApi;
      asGlobalAccessor()._es2panda = env.previousEs2panda;
      fs.rmSync(baseDir, { recursive: true, force: true });
      fs.rmSync(env.tempDir, { recursive: true, force: true });
    }
  });
});
