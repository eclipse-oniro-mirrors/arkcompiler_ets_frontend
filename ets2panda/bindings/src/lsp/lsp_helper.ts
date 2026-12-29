/*
 * Copyright (c) 2025-2026 Huawei Device Co., Ltd.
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

import { LspDriverHelper } from '../common/driver_helper';
import { global } from '../common/global';
import { Es2pandaNativeModule } from '../common/Es2pandaNativeModule';
import { PerfMetricScope } from '../common/perf_helper';
import {
  LspDefinitionData,
  LspDiagsNode,
  LspReferences,
  LspQuickInfo,
  LspClassHierarchy,
  LspCompletionEntryKind,
  LspClassPropertyInfo,
  LspClassHierarchies,
  LspDocumentHighlightsReferences,
  LspCompletionInfo,
  LspLineAndCharacter,
  LspReferenceData,
  LspClassConstructorInfo,
  ApplicableRefactorItemInfo,
  LspApplicableRefactorInfo,
  LspRefactorEditInfo,
  CompletionEntryDetails,
  LspFileTextChanges,
  LspSafeDeleteLocationInfo,
  LspSafeDeleteLocation,
  LspTypeHierarchiesInfo,
  LspTextSpan,
  LspInlayHint,
  LspInlayHintList,
  TextSpan,
  LspSignatureHelpItems,
  CodeFixActionInfo,
  CodeFixActionInfoList,
  LspRenameLocation,
  LspRenameInfoType,
  LspRenameInfoSuccess,
  LspRenameInfoFailure,
  LspSourceLocation,
  LspNodeInfo,
  LspTokenTypeInfo,
  LspTokenNativeInfo,
  LspNode,
  ConstructorInfoFileTextChanges,
  FormatCodeSettingsOptions,
  LspFormattingTextChanges,
  TextChange
} from './lspNode';
import { passString, passStringArray, unpackString } from '../common/private';
import { Es2pandaContextState } from '../generated/Es2pandaEnums';
import {
  BuildConfig,
  Config,
  FileDepsInfo,
  Job,
  JobInfo,
  WorkerInfo,
  ModuleInfo,
  PathConfig,
  TextDocumentChangeInfo,
  NodeInfo,
  AstNodeType
} from '../common/types';
import { PluginDriver, PluginHook } from '../common/ui_plugins_driver';
import { ModuleDescriptor, generateBuildConfigs } from './generateBuildConfig';
import { generateArkTsConfigs, generateModuleInfo } from './generateArkTSConfig';

import * as fs from 'fs';
import * as path from 'path';
import { KInt, KNativePointer, KPointer, KStringPtr, nullptr } from '../common/InteropTypes';
import { passPointerArray } from '../common/private';
import { NativePtrDecoder } from '../common/Platform';
import { Worker as ThreadWorker } from 'worker_threads';
import { ensurePathExists, getFileLanguageVersion } from '../common/utils';
import * as child_process from 'child_process';
import { ATS_SUFFIX, DECL_ATS_SUFFIX, DECL_ETS_SUFFIX, DEFAULT_CACHE_DIR, LANGUAGE_VERSION, TS_SUFFIX } from '../common/preDefine';
import * as crypto from 'crypto';
import * as os from 'os';
import * as JSON5 from 'json5';
import { changeDeclgenFileExtension, matchDeclSuffix } from '../common/utils';
import { logger } from './logger';
import { TextPositionUtils, formEts2pandaCmd } from './utils';
import { ArkTSConfigGenerator } from '../common/arkTSConfigGenerator'

const ets2pandaCmdPrefix = ['-', '--extension', 'ats', '--arktsconfig'];
const LSP_OPTIONS = ['--unused-vars-analyzer'];
// The native node-info lookup treats -1 as a request for the target module's anchor.
const MODULE_DEFINITION_POSITION = -1;

// Keep in sync with the C++ side: GetNodeInfoHandlers (node_matchers.cpp) decides which
// node kinds the extractor emits, and IsNodeInfoSymbolKind (api.cpp) gates them; a kind
// missing there never reaches this conversion table.
const NODE_INFO_KIND_CONVERSIONS: ReadonlyMap<AstNodeType, AstNodeType> = new Map([
  [AstNodeType.ETS_MODULE, AstNodeType.CLASS_DECLARATION],
  [AstNodeType.TS_MODULE_DECLARATION, AstNodeType.CLASS_DECLARATION],
  [AstNodeType.TS_ENUM_DECLARATION, AstNodeType.CLASS_DECLARATION],
  [AstNodeType.TS_ENUM_MEMBER, AstNodeType.CLASS_PROPERTY],
  [AstNodeType.FUNCTION_DECLARATION, AstNodeType.METHOD_DEFINITION]
]);

// Kinds whose node info chain elements can never be matched back by the node matchers
// (GetNodeMatchers in node_matchers.cpp); keep both lists aligned when adding kinds.
const UNMATCHABLE_NODE_KINDS: ReadonlySet<AstNodeType> = new Set([
  AstNodeType.EMPTY_STATEMENT,
  AstNodeType.EXPRESSION_STATEMENT,
  AstNodeType.RETURN_STATEMENT,
  AstNodeType.ETS_FUNCTION_TYPE,
  AstNodeType.TS_FUNCTION_TYPE,
  AstNodeType.FUNCTION_EXPRESSION
]);

function initBuildEnv(): void {
  const currentPath: string | undefined = process.env.PATH;
  let pandaLibPath: string = process.env.PANDA_LIB_PATH
    ? process.env.PANDA_LIB_PATH
    : path.resolve(__dirname, '../../../ets2panda/lib');
  process.env.PATH = `${currentPath}${path.delimiter}${pandaLibPath}`;
}

interface GlobalWithOptionalGc {
  gc?: () => void;
}

interface TimeoutWithUnref {
  unref?(): void;
}

interface mainFileCache {
  fileContent: string;
  fileConfig: Config;
  fileContext: KNativePointer;
  fileHash: string;
  arktsConfigPath: string;
}

export class Lsp {
  private pandaLibPath: string;
  private pandaBinPath: string;
  private getFileContent: (filePath: string) => string;
  private filesMap: Map<string, mainFileCache>; // Map<fileName, fileContent>
  private cacheDir: string;
  private globalContextPtr?: KNativePointer;
  private globalConfig?: Config;
  private globalLspDriverHelper?: LspDriverHelper;
  private defaultArkTsConfig: string;
  private defaultBuildConfig: BuildConfig;
  private fileDependencies: string;
  private pendingInvalidationRoots: Set<string> = new Set<string>();
  private compiledFileHashes: Map<string, string> = new Map<string, string>();
  private compiledFileConfigs?: Map<string, string> = new Map<string, string>();
  private loadedArkTsConfigs?: Set<string> = new Set<string>();
  private loadedDeclBindings?: Map<string, string> = new Map<string, string>();
  private configSwitchCount: number = 0;
  // Stay true only if an exception escapes after native _IncrementalPrepareProgram mutated the context and before JS bookkeeping finishes.
  private activeContextMutatedDuringPrepare: boolean = false;
  private activeContextMutatedDuringRestore: boolean = false;
  private diagnosticFiles: Set<string> = new Set<string>();
  private pendingInitialDiagnosticFiles: Set<string> = new Set<string>();
  private diagnosticsOwnerFile: string | undefined = undefined;
  private inMemoryFileContents: Map<string, string> = new Map<string, string>();
  private buildConfigs: Record<string, BuildConfig>; // Map<moduleName, build_config.json>
  private moduleInfos: Record<string, ModuleInfo>; // Map<fileName, ModuleInfo>
  private reverseModuleDeps: Map<string, Set<string>>;
  private reverseClosureCache: Map<string, Set<string>> = new Map();
  private pathConfig: PathConfig;
  private lspDriverHelper = new LspDriverHelper();
  private declFileMap: Record<string, string> = {}; // Map<declFilePath, sourceFilePath>
  // Only unmapped callbacks need the original symbol ID. SDK queries use the source file's bindings.
  private nodeInfoOriginMemo: Map<string, KNativePointer> = new Map();
  private indexedDynamicDecls: Set<string> = new Set(); // dynamic SDK decl files already indexed
  // Caches for the dynamic SDK decl indexing: the reference queries run on every cursor
  // idle (reference highlight), so the file scan and the arktsconfig parse must not be
  // repeated per query - a multi-megabyte arktsconfig parse per query would grow the
  // runtime heap high-water mark permanently. The dependencies cache is dropped on
  // update(): the regenerated configs keep their paths, and a path-keyed entry would
  // keep serving the pre-sync parse to the reverse-view rebuild.
  private dynamicImportScanCache: Map<string, { hash: string; imports: string[] }> = new Map();
  private dynamicDeclDependenciesCache: Map<string, Record<string, { path?: string; sourceFilePath?: string }>> = new Map();
  private arkTsConfigBaseUrls: Map<string, string> = new Map();
  // Lazy reverse view of the arktsconfig 'dependencies' section: dynamic declaration file ->
  // the set of import keys that resolve to it ('dynlib/Utils' virtual keys and the entry
  // package name). Rebuilt on update() when the arktsconfig files are regenerated.
  private dynamicDeclImportKeys: Map<string, Set<string>> | undefined;
  // Normalized path lookup cache derived from dynamicDeclImportKeys for O(1) isDynamicDeclFile().
  private normalizedDynamicDeclPaths: Set<string> | undefined;
  private normalizedDynamicDeclPathsSource: Map<string, Set<string>> | undefined;
  // Reverse view from normalized dynamic declaration path -> owning arktsconfig path.
  private dynamicDeclArkTsConfigs: Map<string, string> | undefined;
  // Content fingerprints of the generated arktsconfig files: the rewrite keeps the file paths,
  // so only the content tells update() that the active context (which parsed its config at
  // creation) must be recreated.
  private arktsConfigHashes: Map<string, string> = new Map();
  // Wall-clock mark of the last config/declaration sync START; the declaration mtimes are
  // compared against it as a change filter for the refresh in applyConfigSync. The start
  // (not the end) of a sync is the watermark: a declaration rewritten by an external declgen
  // task while the sync was still scanning other files carries an mtime below the end mark
  // and would stay filtered out of every later sync otherwise.
  private lastDeclSyncTimestamp: number = 0;
  // Debounced export-index registrations of the decl edit path. Rebuilding the index of one
  // declaration costs a full checked temporary context (the stdlib parse dominates: seconds
  // and hundreds of MB of native heap that the destroy does not return), so every keystroke
  // on a declaration file would block the edit loop and grow the resident heap linearly. The
  // edits only stage the latest content here; a single timer flush re-indexes each touched
  // declaration once after the burst settles.
  private pendingDeclIndexByPath: Map<string, string> = new Map();
  private pendingDeclIndexTimer: ReturnType<typeof setTimeout> | undefined;
  // Content fingerprints of declarations whose export-index registration failed. The
  // registration builds a full checked context per attempt (the stdlib parse dominates),
  // so a declaration the local parser cannot fully process (e.g. generated by a newer SDK)
  // would otherwise be retried on every query that walks the file's dynamic imports -
  // each reference call of any consumer would rebuild and strand another context-sized
  // heap chunk. A recorded failure suppresses the retries until the content changes.
  private failedDeclIndexHashes: Map<string, string> = new Map();
  private enablePerfMetric: boolean = false;
  private perfMetricLogFilePath: string = '';
  private kitFiles: string[] = [];
  private disposed: boolean = false;
  private idleRecycleTimer: ReturnType<typeof setTimeout> | undefined = undefined;
  private lastQueryTimestamp: number = 0;
  private consecutiveEditsCount: number = 0;
  private baselineRssMB: number = 0;
  private idleRecyclePostponeCount: number = 0;
  private lastRecycleTimestamp: number = 0;

  public static idleRecycleDelayMs: number = 60000;
  public static highMemoryRecycleDelayMs: number = 3000;
  public static queryActivityQuietWindowMs: number = 2000;
  public static consecutiveEditsThreshold: number = 25;
  public static highMemoryGrowthThresholdMB: number = 768;
  public static memoryGrowthThresholdMB: number = 1024;
  public static maxProcessRssLimitMB: number = 4096;
  public static maxIdleRecyclePostponeCount: number = 3;
  public static minRecycleIntervalMs: number = 90000;
  public static declIndexDebounceMs: number = 1000;
  public static NODE_INFO_ORIGIN_MEMO_LIMIT: number = 2048;
  // Caps Options::cachedArktsConfigs_ per active Context because surviving declaration Programs retain raw pointers into
  // ArkTsConfig::dependencies_; exceeding the cap triggers context rebuild / temporary fallback to reclaim memory.
  private static readonly maxLoadedArkTsConfigsPerContext: number = 32;
  // Shortens idle recycle delay to highMemoryRecycleDelayMs (3s) after repeated cross-module switches so dead
  // user Programs accumulated by EvictPrograms are freed promptly via idle context recycle.
  public static highSwitchCountRecycleThreshold: number = 40;

  constructor(
    pathConfig: PathConfig,
    getContentCallback?: (filePath: string) => string,
    modules?: ModuleDescriptor[],
    plugins?: string[]
  ) {
    initBuildEnv();
    this.cacheDir =
      pathConfig.cacheDir !== undefined ? pathConfig.cacheDir : path.join(pathConfig.projectPath, DEFAULT_CACHE_DIR);
    this.fileDependencies = path.join(this.cacheDir, 'file_dependencies.json');
    this.pandaLibPath = process.env.PANDA_LIB_PATH
      ? process.env.PANDA_LIB_PATH
      : path.resolve(__dirname, '../../../ets2panda/lib');
    this.pandaBinPath = process.env.PANDA_BIN_PATH
      ? process.env.PANDA_BIN_PATH
      : path.resolve(__dirname, '../../../ets2panda/bin');
    this.filesMap = new Map<string, mainFileCache>();
    this.getFileContent = getContentCallback || ((path: string): string => fs.readFileSync(path, 'utf8'));
    this.buildConfigs = generateBuildConfigs(pathConfig, modules ? modules : [], plugins);
    this.moduleInfos = this.normalizeModuleInfosKeys(generateArkTsConfigs(this.buildConfigs, this.kitFiles));
    this.reverseModuleDeps = this.buildReverseModuleDeps();
    this.pathConfig = pathConfig;
    this.defaultArkTsConfig = Object.values(this.moduleInfos)[0].arktsConfigFile;
    this.defaultBuildConfig = Object.values(this.buildConfigs)[0];
    PluginDriver.getInstance().initPlugins(this.defaultBuildConfig);
    this.lspDriverHelper.memInitialize(this.pandaLibPath);
    this.refreshBaselineRss('Lsp constructed');
    try {
      global.es2panda._initSymbolReferenceIndex();
    } catch (error) {
      logger.warn(`init symbol reference index failed: ${String(error)}`);
    }
    this.seedArkTsConfigHashes();
    this.lastDeclSyncTimestamp = Date.now();
  }

  // Partially update for new file
  updateModuleInfos(module: ModuleDescriptor, newFilePath: String): void {
    const normalizedPath = this.normalizeDriveLetter(newFilePath.valueOf());
    let buildConfig = this.buildConfigs[module.name];
    buildConfig.compileFiles.push(normalizedPath);
    let moduleInfo = generateModuleInfo(this.buildConfigs, buildConfig);
    this.moduleInfos[normalizedPath] = moduleInfo;
  }

  // Full update for `Sync Now`
  update(modules: ModuleDescriptor[]): void {
    // The declaration set diff must be captured before the regeneration rewrites the
    // arktsconfig files (the parse cache would already serve the new content): a
    // declaration dropped by this sync (deleted source, manifest repair) keeps its global
    // symbol index contributions otherwise - destroying the active context does not clear
    // them, and auto import would keep suggesting the deleted symbols when no separate
    // deleteFile notification arrives.
    const prevDeclPaths = new Set(this.getDynamicDeclImportKeys().keys());
    const prevBuildConfigs = this.buildConfigs;
    const prevReverseModuleDeps = this.reverseModuleDeps;
    this.nodeInfoOriginMemo.clear();
    const nextBuildConfigs = generateBuildConfigs(this.pathConfig, modules);
    const nextModuleInfos = this.normalizeModuleInfosKeys(generateArkTsConfigs(nextBuildConfigs));
    const invalidationRoots = this.collectInvalidationRoots(prevBuildConfigs, nextBuildConfigs);

    this.buildConfigs = nextBuildConfigs;
    this.moduleInfos = nextModuleInfos;
    this.reverseModuleDeps = this.buildReverseModuleDeps();
    this.invalidateReverseClosureCache(invalidationRoots, prevReverseModuleDeps, this.reverseModuleDeps);
    // The regenerated arktsconfig files may carry new or changed declaration entries. The
    // rewrite keeps the file paths, so the dependencies parse cache keyed by them is dropped
    // as well: the reverse view rebuild reads the config through that cache, and a surviving
    // entry would keep serving the pre-sync parse - a freshly generated declaration entry
    // would stay invisible to the refresh routing and its edits would take the regular
    // project-file path instead.
    this.dynamicDeclImportKeys = undefined;
    this.dynamicInteropSources = undefined;
    this.normalizedDynamicDeclPaths = undefined;
    this.normalizedDynamicDeclPathsSource = undefined;
    this.dynamicDeclArkTsConfigs = undefined;
    this.dynamicDeclDependenciesCache.clear();
    this.arkTsConfigBaseUrls.clear();
    // The freshly rewritten configs and the declaration changes that triggered this sync are
    // invisible to the already active context (it parsed its config at creation and cached
    // the parsed declarations); push them through before the next query runs.
    this.applyConfigSync();
    // Expunge the declarations the new generation no longer registers: the refresh above
    // only walks the new reverse view, so nothing else removes their index contributions.
    const nextDeclPaths = this.getDynamicDeclImportKeys();
    prevDeclPaths.forEach((declPath) => {
      if (!nextDeclPaths.has(declPath)) {
        this.tryRemoveSymbolReferenceIndex(declPath);
        this.indexedDynamicDecls.delete(declPath);
      }
    });
  }

  // The module infos are keyed per source file, so a module with N files lists its generated
  // arktsconfig N times. Every config-level walk must iterate the deduplicated config set:
  // repeated processing would re-read and re-hash the same config per file and, worse, push
  // the same import key N times into the reverse view - one declaration edit would then run
  // N identical native refreshes, each appending the full declaration text to the native
  // static import cache.
  private getArkTsConfigFiles(): Set<string> {
    const configFiles = new Set<string>();
    if (!this.moduleInfos) {
      return configFiles;
    }
    Object.values(this.moduleInfos).forEach((moduleInfo) => {
      configFiles.add(moduleInfo.arktsConfigFile);
    });
    return configFiles;
  }

  // Records the content fingerprints of the freshly generated arktsconfig files. A rewrite
  // keeps the file paths, so update() can only detect a real change through the content.
  private seedArkTsConfigHashes(): void {
    this.arktsConfigHashes.clear();
    this.getArkTsConfigFiles().forEach((arktsConfigFile) => {
      const hash = this.hashFileContent(arktsConfigFile);
      if (hash !== undefined) {
        this.arktsConfigHashes.set(arktsConfigFile, hash);
      }
    });
  }

  private hashFileContent(filePath: string): string | undefined {
    try {
      return this.computeContentHash(fs.readFileSync(filePath, 'utf-8'));
    } catch (error) {
      return undefined;
    }
  }

  // The regenerated arktsconfig files whose content no longer matches the seeded
  // fingerprints: a rewrite keeps the file paths, so only the content tells a real change.
  private collectChangedConfigFiles(): Set<string> {
    const changedConfigFiles = new Set<string>();
    this.getArkTsConfigFiles().forEach((arktsConfigFile) => {
      const hash = this.hashFileContent(arktsConfigFile);
      if (hash === undefined) {
        return;
      }
      if (this.arktsConfigHashes.get(arktsConfigFile) !== hash) {
        changedConfigFiles.add(arktsConfigFile);
        this.arktsConfigHashes.set(arktsConfigFile, hash);
      }
    });
    return changedConfigFiles;
  }

  // Declarations regenerated since the last sync: the mtime is only a change filter, the
  // refresh always pushes the re-read content, so a filtered miss degrades to the previous
  // behavior instead of guessing wrong. The content is read only for the changed subset:
  // the dependencies section lists the whole interop declaration set (the SDK entries
  // included) and reading it in full on every sync would cost unbounded I/O.
  private collectChangedDecls(): Array<{ declPath: string; importKeys: Set<string>; content: string }> {
    const changedDecls: Array<{ declPath: string; importKeys: Set<string>; content: string }> = [];
    if (!this.hasExternalProgramRefreshSupport()) {
      return changedDecls;
    }
    this.getDynamicDeclImportKeys().forEach((importKeys, declPath) => {
      let mtimeMs: number;
      try {
        mtimeMs = fs.statSync(declPath).mtimeMs;
      } catch (error) {
        // Deleted declaration: the repaired manifest drops its key and the context rebuild
        // re-resolves the import against the new config.
        return;
      }
      if (mtimeMs <= this.lastDeclSyncTimestamp) {
        return;
      }
      let content: string;
      try {
        content = fs.readFileSync(declPath, 'utf-8').replace(/\r\n/g, '\n');
      } catch (error) {
        // Vanished between the stat and the read: same treatment as a deleted declaration.
        return;
      }
      changedDecls.push({ declPath, importKeys, content });
    });
    return changedDecls;
  }

  // The `Sync Now` side effects beyond the configuration objects. The hvigor declgen task may
  // have changed declaration files right before the IDE triggered this sync while the separate
  // interop-context task has not caught up - exactly the moment the repaired manifest covers
  // (the arktsconfig regeneration already used the scanned declarations). Two things stay
  // stale in the active context otherwise: (1) the config parsed at context creation - a
  // rewritten config with new dependency keys is invisible until the context is recreated,
  // and (2) the parsed declaration programs, the static content cache entries and the symbol
  // index exports. A changed config destroys the active context (the next query rebuilds it
  // against the new config and the refreshed cache); a config-preserving declaration change
  // only forces the consumer recompile.
  private applyConfigSync(): void {
    // The watermark this sync records is its start moment (see lastDeclSyncTimestamp): the
    // declaration scan below is not instantaneous, and an end mark would filter out every
    // declaration an external declgen task rewrote in between.
    const syncStartTimestamp = Date.now();
    const changedConfigFiles = this.collectChangedConfigFiles();
    const changedDecls = this.collectChangedDecls();

    const activeEntry = this.filesMap.size === 1 ? Array.from(this.filesMap.entries())[0] : undefined;
    // Without an active context the native side still refreshes the static content cache;
    // the empty context must be the canonical null pointer (a plain number would be taken
    // for a pointer-table handle and rejected by the native coercion).
    const contextPtr = activeEntry ? activeEntry[1].fileContext : nullptr;
    changedDecls.forEach(({ declPath, importKeys, content }) => {
      this.tryRemoveSymbolReferenceIndex(declPath);
      this.indexedDynamicDecls.delete(declPath);
      // The sync registers the fresh content up front; a staged re-index of the same
      // declaration is superseded (its editor text already flowed through the refresh
      // below on every edit).
      this.cancelPendingDeclIndex(declPath);
      importKeys.forEach((importKey) => {
        global.es2pandaPublic._RefreshExternalProgram(contextPtr, importKey, declPath, content);
      });
      global.es2pandaPublic._RefreshExternalProgram(contextPtr, declPath, declPath, content);
      // The consumer recompile only re-registers the exports when the active file imports the
      // module; a temporary context keeps the index complete regardless of the editor focus.
      this.indexDynamicDeclFile(declPath, content);
    });

    if (activeEntry !== undefined) {
      const activeConfigChanged =
        changedConfigFiles.has(activeEntry[1].arktsConfigPath) ||
        Array.from(changedConfigFiles).some((cfgPath) =>
          this.loadedArkTsConfigs?.has(this.normalizePathForComparison(cfgPath))
        );
      if (activeConfigChanged) {
        this.destroyCorruptedActiveContext(activeEntry[1]);
      } else if (changedDecls.length > 0) {
        // Same-config declaration refresh: force-recompile the active consumer so the checker
        // and the symbol index observe the new content.
        this.prepareFileCache(activeEntry[0], { newDoc: activeEntry[1].fileContent }, false, true);
      }
    }
    this.lastDeclSyncTimestamp = syncStartTimestamp;
  }

  deleteFile(fileName: string): void {
    fileName = this.normalizeDriveLetter(fileName);
    this.inMemoryFileContents.delete(fileName);
    this.nodeInfoOriginMemo.clear();
    if (this.isDynamicDeclFile(fileName) && this.hasExternalProgramRefreshSupport()) {
      // A removed declaration must invalidate its consumers the same way a change does; the
      // empty content keeps the import resolvable-but-empty instead of serving stale exports.
      // The exports are not re-registered: the temporary context would fall back to the disk
      // text (the empty string is no usable source) and re-introduce the stale exports the
      // refresh has just removed. A staged index registration of the deleted declaration
      // is dropped with it.
      this.cancelPendingDeclIndex(fileName);
      this.refreshDynamicDecl(fileName, '', false);
      return;
    }
    if (this.filesMap.size === 1) {
      const [, activeFileCache] = Array.from(this.filesMap.entries())[0];
      this.invalidateDependantsByRoot(activeFileCache.fileContext, fileName);
      global.es2pandaPublic._DeleteProgramForFile(activeFileCache.fileContext, fileName);
      this.tryRemoveSymbolReferenceIndex(fileName);
      this.compiledFileHashes.delete(fileName);
      this.compiledFileConfigs?.delete(fileName);
      this.diagnosticFiles.delete(fileName);
      this.pendingInitialDiagnosticFiles.delete(fileName);
      this.pendingInvalidationRoots.delete(fileName);
    }
  }

  modifyFilesMap(fileName: string, fileContent: TextDocumentChangeInfo): void {
    fileName = this.normalizeDriveLetter(fileName);
    this.inMemoryFileContents.set(fileName, fileContent.newDoc);
    // The memo keys map to symbol IDs hashed from declaration offsets (BuildSymbolId):
    // an edit shifts those offsets, so a surviving entry would resolve to the wrong span
    // or a symbol that no longer exists. Clear it with the other caches until the index
    // is rebuilt; a fresh reference query repopulates the correct entries. Optional
    // chaining: this method is also driven on prototype-only instances in unit tests.
    this.nodeInfoOriginMemo?.clear();
    if (this.isDynamicDeclFile(fileName) && this.hasExternalProgramRefreshSupport()) {
      // A declaration edit is not a project source edit: it must not become the active file
      // context. Route it through the external refresh so the consumers observe the change.
      // The memory guard applies here as well: the declaration edit path allocates the most
      // native heap of any edit (the re-index flush builds full checked contexts), so an
      // unguarded burst would push the resident memory through the recycle thresholds with
      // no countermeasure ever firing (the early return below used to skip it).
      this.checkAndProactivelyRecycleBeforeEdit();
      this.refreshDynamicDecl(fileName, fileContent.newDoc);
      return;
    }
    this.consecutiveEditsCount++;
    this.checkAndProactivelyRecycleBeforeEdit();
    const wasEmpty = this.filesMap.size === 0;
    const fileCache = this.prepareFileCache(fileName, fileContent, true);
    if (wasEmpty && fileCache !== undefined) {
      this.prepareFileCacheFromActiveContext(fileName, fileCache.fileContent, fileCache.fileHash, true);
    }
    this.scheduleIdleContextRecycle();
  }

  private getCurrentRssMB(): number {
    return typeof process !== 'undefined' && typeof process.memoryUsage === 'function'
      ? process.memoryUsage().rss / (1024 * 1024)
      : 0;
  }

  // The baseline marks the expected steady-state resident memory: the memory guard
  // only reacts to growth beyond it. It is captured at warm-up points (construction,
  // initAstCache, after each recycle), never in between.
  private refreshBaselineRss(reason: string): number {
    const rssMB = this.getCurrentRssMB();
    if (rssMB > 0) {
      this.baselineRssMB = rssMB;
    }
    logger.info(`[LSP MemGuard] Baseline RSS recorded at ${this.baselineRssMB.toFixed(1)} MB (${reason})`);
    return rssMB;
  }

  private isRecycleCooldownElapsed(): boolean {
    return this.lastRecycleTimestamp === 0 || Date.now() - this.lastRecycleTimestamp >= Lsp.minRecycleIntervalMs;
  }

  private checkAndProactivelyRecycleBeforeEdit(): void {
    if (this.disposed || this.isTestEnv() || this.filesMap.size === 0) {
      return;
    }
    const currentRssMB = this.getCurrentRssMB();
    const growthMB = currentRssMB - this.baselineRssMB;
    const rssLimitBreached = Lsp.maxProcessRssLimitMB > 0 && currentRssMB >= Lsp.maxProcessRssLimitMB;
    const growthBreached = this.baselineRssMB > 0 && growthMB >= Lsp.memoryGrowthThresholdMB;
    if (!rssLimitBreached && !growthBreached) {
      return;
    }
    // A growth breach within the cooldown defers to the idle channel: at this growth
    // level getAdaptiveRecycleDelay() already shortens the idle delay, while the
    // synchronous destroy-and-rebuild here is exactly what stalled the edit. Only the
    // hard RSS limit keeps the synchronous emergency path.
    if (!rssLimitBreached && !this.isRecycleCooldownElapsed()) {
      logger.info(
        `[LSP MemGuard] Memory growth before edit deferred to idle recycle (consecutive edits: ${this.consecutiveEditsCount}, growth: ${growthMB.toFixed(1)} MB, RSS: ${currentRssMB.toFixed(1)} MB)`
      );
      return;
    }
    logger.info(
      `[LSP MemGuard] Proactive emergency recycle triggered before edit (consecutive edits: ${this.consecutiveEditsCount}, growth: ${growthMB.toFixed(1)} MB, RSS: ${currentRssMB.toFixed(1)} MB)`
    );
    this.proactiveResetEHeap();
  }

  private proactiveResetEHeap(): void {
    this.clearIdleRecycleTimer();
    this.lastRecycleTimestamp = Date.now();
    this.disposeCachedContexts();
    if (global.es2panda && typeof global.es2panda._resetEHeap === 'function') {
      global.es2panda._resetEHeap();
    }
    const runtimeGlobal = globalThis as unknown as GlobalWithOptionalGc;
    if (typeof runtimeGlobal.gc === 'function') {
      runtimeGlobal.gc();
    }
    this.consecutiveEditsCount = 0;
    this.refreshBaselineRss('proactive emergency recycle');
  }

  public clearIdleRecycleTimer(): void {
    if (this.idleRecycleTimer !== undefined) {
      clearTimeout(this.idleRecycleTimer);
      this.idleRecycleTimer = undefined;
    }
  }

  private isTestEnv(): boolean {
    if (typeof process === 'undefined' || !process.env) {
      return false;
    }
    if (process.env.FORCE_LSP_IDLE_RECYCLE === 'true') {
      return false;
    }
    return (
      process.env.NODE_ENV === 'test' ||
      process.env.JEST_WORKER_ID !== undefined ||
      process.env.DISABLE_LSP_IDLE_RECYCLE === 'true'
    );
  }

  private getAdaptiveRecycleDelay(): number {
    const currentRssMB =
      typeof process !== 'undefined' && typeof process.memoryUsage === 'function'
        ? process.memoryUsage().rss / (1024 * 1024)
        : 0;
    const growthMB = currentRssMB - this.baselineRssMB;
    const isHighMemoryGrowth = this.baselineRssMB > 0 && growthMB >= Lsp.highMemoryGrowthThresholdMB;
    const isHighSwitchCount = (this.configSwitchCount ?? 0) >= Lsp.highSwitchCountRecycleThreshold;
    if (isHighMemoryGrowth || isHighSwitchCount) {
      return Lsp.highMemoryRecycleDelayMs;
    }
    return Lsp.idleRecycleDelayMs;
  }

  private scheduleIdleContextRecycle(delayMs?: number): void {
    if (this.disposed || this.isTestEnv()) {
      return;
    }
    this.clearIdleRecycleTimer();
    if (delayMs === undefined) {
      this.idleRecyclePostponeCount = 0;
    }
    const delay = delayMs !== undefined ? delayMs : this.getAdaptiveRecycleDelay();
    this.idleRecycleTimer = setTimeout(() => {
      this.recycleContextOnIdle();
    }, delay);
    const timerObj = this.idleRecycleTimer as unknown as TimeoutWithUnref | undefined;
    if (timerObj && typeof timerObj.unref === 'function') {
      timerObj.unref();
    }
  }

  public isIdleRecycleTimerActive(): boolean {
    return this.idleRecycleTimer !== undefined;
  }

  public getConsecutiveEditsCount(): number {
    return this.consecutiveEditsCount;
  }

  public getIdleRecyclePostponeCount(): number {
    return this.idleRecyclePostponeCount;
  }

  public setLastQueryTimestampForTest(timestamp: number): void {
    this.lastQueryTimestamp = timestamp;
  }

  private shouldPostponeIdleRecycle(): boolean {
    const timeSinceLastQuery = Date.now() - this.lastQueryTimestamp;
    if (
      this.lastQueryTimestamp > 0 &&
      timeSinceLastQuery < Lsp.queryActivityQuietWindowMs &&
      this.idleRecyclePostponeCount < Lsp.maxIdleRecyclePostponeCount
    ) {
      this.idleRecyclePostponeCount++;
      logger.info(
        `[LSP MemGuard] Active query detected (${timeSinceLastQuery}ms ago). Postponing Context recycle by ${Lsp.queryActivityQuietWindowMs}ms (postpone count: ${this.idleRecyclePostponeCount}/${Lsp.maxIdleRecyclePostponeCount})`
      );
      this.scheduleIdleContextRecycle(Lsp.queryActivityQuietWindowMs);
      return true;
    }
    this.idleRecyclePostponeCount = 0;
    return false;
  }

  private rebuildActiveContext(
    activeFilePath: string,
    fileSource: string,
    hash: string,
    beforeRssMB: string,
    destroyCost: number
  ): void {
    if (this.disposed) {
      return;
    }
    const recreateStart = Date.now();
    const newCache = this.createFileCache(activeFilePath, fileSource, hash, true);
    // The fresh context only holds the active file and its direct imports; the
    // incremental prepare resolves the full import chain and caches the diagnostics,
    // making the first query after the recycle as fast as after an edit (an edit
    // runs the same path through prepareFileCacheFromActiveContext).
    if (newCache !== undefined) {
      this.prepareFileCacheFromActiveContext(activeFilePath, fileSource, hash, true);
    }
    const createCost = Date.now() - recreateStart;

    const afterRssMB = this.refreshBaselineRss('idle context recycle completed').toFixed(1);

    if (newCache !== undefined) {
      logger.info(
        `[LSP MemGuard] Context recycled successfully! Destroy: ${destroyCost}ms, Recreate: ${createCost}ms. RSS: ${beforeRssMB} MB -> ${afterRssMB} MB`
      );
    } else {
      logger.error(`[LSP MemGuard] Context recreate returned undefined for ${activeFilePath}`);
    }
  }

  public recycleContextOnIdle(): void {
    this.clearIdleRecycleTimer();
    if (this.disposed || this.filesMap.size === 0 || this.shouldPostponeIdleRecycle()) {
      return;
    }
    // Back-to-back recycles (post-recycle warm-up counted as fresh growth) made the
    // guard oscillate: rearm the timer for the rest of the cooldown instead.
    if (!this.isRecycleCooldownElapsed()) {
      const remainingMs = Math.max(Lsp.minRecycleIntervalMs - (Date.now() - this.lastRecycleTimestamp), 1);
      this.scheduleIdleContextRecycle(remainingMs);
      return;
    }

    const firstEntry = Array.from(this.filesMap.entries())[0];
    if (!firstEntry || !firstEntry[1]) {
      return;
    }
    const [activeFilePath, activeFileCache] = firstEntry;
    const fileSource = activeFileCache.fileContent;
    const hash = activeFileCache.fileHash || this.computeContentHash(fileSource);

    const beforeRssMB = this.getCurrentRssMB().toFixed(1);
    const startTime = Date.now();

    logger.info(
      `[LSP MemGuard] Idle detected without onDidChange. Starting Context recycle for: ${activeFilePath} (Current RSS: ${beforeRssMB} MB, Consecutive Edits: ${this.consecutiveEditsCount})`
    );

    try {
      this.lastRecycleTimestamp = Date.now();
      this.disposeCachedContexts();
      const destroyCost = Date.now() - startTime;

      if (global.es2panda && typeof global.es2panda._resetEHeap === 'function') {
        global.es2panda._resetEHeap();
      }
      const runtimeGlobal = globalThis as unknown as GlobalWithOptionalGc;
      if (typeof runtimeGlobal.gc === 'function') {
        runtimeGlobal.gc();
      }
      this.consecutiveEditsCount = 0;
      this.rebuildActiveContext(activeFilePath, fileSource, hash, beforeRssMB, destroyCost);
    } catch (error) {
      logger.error(`[LSP MemGuard] Context recycle exception: ${String(error)}`);
    }
  }

  private normalizePathForComparison(fileName: string): string {
    const normalizedPath = path.normalize(path.resolve(fileName));
    return process.platform === 'win32' ? normalizedPath.toLowerCase() : normalizedPath;
  }

  private normalizeDriveLetter(fileName: string): string {
    if (
      typeof process !== 'undefined' &&
      process.platform === 'win32' &&
      fileName.length >= 2 &&
      fileName[1] === ':'
    ) {
      const drive = fileName[0];
      if (drive >= 'a' && drive <= 'z') {
        return drive.toUpperCase() + fileName.slice(1);
      }
    }
    return fileName;
  }

  private normalizeModuleInfosKeys(infos: Record<string, ModuleInfo>): Record<string, ModuleInfo> {
    if (typeof process === 'undefined' || process.platform !== 'win32') {
      return infos;
    }
    const normalized: Record<string, ModuleInfo> = {};
    for (const [k, v] of Object.entries(infos)) {
      normalized[this.normalizeDriveLetter(k)] = v;
    }
    return normalized;
  }

  private getModuleInfo(fileName: string): ModuleInfo | undefined {
    if (!this.moduleInfos) {
      return undefined;
    }
    const filePath = this.normalizeDriveLetter(path.resolve(fileName));
    const moduleInfo = this.moduleInfos[filePath];
    if (moduleInfo || process.platform !== 'win32') {
      return moduleInfo;
    }

    const normalizedFilePath = this.normalizePathForComparison(filePath);
    const moduleFilePath = Object.keys(this.moduleInfos).find(
      (candidate) => this.normalizePathForComparison(candidate) === normalizedFilePath
    );
    return moduleFilePath === undefined ? undefined : this.moduleInfos[moduleFilePath];
  }

  private isPathUnderDirectory(directory: string, targetPath: string): boolean {
    const normalizedDir = this.normalizePathForComparison(directory);
    const normalizedTarget = this.normalizePathForComparison(targetPath);
    const dirPrefix = normalizedDir.endsWith(path.sep) ? normalizedDir : normalizedDir + path.sep;
    return normalizedTarget === normalizedDir || normalizedTarget.startsWith(dirPrefix);
  }

  private getArkTsConfigModuleRoots(): Map<string, string[]> {
    const moduleRoots = new Map<string, string[]>();
    if (!this.moduleInfos) {
      return moduleRoots;
    }
    Object.values(this.moduleInfos).forEach((moduleInfo) => {
      if (!moduleInfo.arktsConfigFile || !moduleInfo.moduleRootPath) {
        return;
      }
      const roots = moduleRoots.get(moduleInfo.arktsConfigFile) ?? [];
      const normalizedRoot = this.normalizePathForComparison(moduleInfo.moduleRootPath);
      if (!roots.includes(normalizedRoot)) {
        roots.push(normalizedRoot);
      }
      moduleRoots.set(moduleInfo.arktsConfigFile, roots);
    });
    return moduleRoots;
  }

  private getDynamicDeclArkTsConfigs(): Map<string, string> {
    if (this.dynamicDeclArkTsConfigs !== undefined) {
      return this.dynamicDeclArkTsConfigs;
    }
    const declConfigs = new Map<string, string>();
    const moduleRootsByConfig = this.getArkTsConfigModuleRoots();
    const isOwnedByConfig = (declPath: string, arktsConfigFile: string): boolean => {
      const roots = moduleRootsByConfig.get(arktsConfigFile) ?? [];
      return roots.some((root) => this.isPathUnderDirectory(root, declPath));
    };

    const configFiles = Array.from(this.getArkTsConfigFiles());
    if (configFiles.length === 0 && this.dynamicDeclDependenciesCache) {
      this.dynamicDeclDependenciesCache.forEach((_, arktsConfigFile) => configFiles.push(arktsConfigFile));
    }

    configFiles.forEach((arktsConfigFile) => {
      const dependencies = this.getDynamicDeclDependencies(arktsConfigFile);
      if (dependencies === undefined) {
        return;
      }
      Object.values(dependencies).forEach((entry) => {
        if (!entry?.path) {
          return;
        }
        const normalizedDeclPath = this.normalizePathForComparison(entry.path);
        const existingConfig = declConfigs.get(normalizedDeclPath);
        if (existingConfig === undefined || (!isOwnedByConfig(normalizedDeclPath, existingConfig) && isOwnedByConfig(normalizedDeclPath, arktsConfigFile))) {
          declConfigs.set(normalizedDeclPath, arktsConfigFile);
        }
      });
    });

    this.dynamicDeclArkTsConfigs = declConfigs;
    return this.dynamicDeclArkTsConfigs;
  }

  private getDeclArkTsConfigFile(fileName: string): string | undefined {
    if (!this.moduleInfos && !this.dynamicDeclDependenciesCache) {
      return undefined;
    }
    return this.getDynamicDeclArkTsConfigs().get(this.normalizePathForComparison(fileName));
  }

  private getArkTsConfigPath(fileName: string, preferModuleArkTsConfig: boolean): string {
    const moduleArkTsConfig = this.getModuleInfo(fileName)?.arktsConfigFile ?? this.getDeclArkTsConfigFile(fileName);
    const arkTsConfig = preferModuleArkTsConfig
      ? moduleArkTsConfig || process.env.ARKTSCONFIG || this.defaultArkTsConfig
      : process.env.ARKTSCONFIG || moduleArkTsConfig || this.defaultArkTsConfig;
    if (!arkTsConfig) {
      logger.error('Missing arktsconfig for ', path.resolve(fileName));
    }
    return arkTsConfig;
  }

  private hasSameArkTsConfig(left: string, right: string): boolean {
    return this.normalizePathForComparison(left) === this.normalizePathForComparison(right);
  }

  public hasArkTsConfigSwitchSupport(): boolean {
    const switcher = global.es2pandaPublic?._SwitchArkTsConfig;
    return switcher !== undefined && switcher !== Es2pandaNativeModule.prototype._SwitchArkTsConfig;
  }

  private hasConflictingDeclBindings(arktsConfigPath: string): boolean {
    if (!this.loadedDeclBindings || this.loadedDeclBindings.size === 0) {
      return false;
    }
    const deps = this.getDynamicDeclDependencies(arktsConfigPath);
    if (!deps) {
      // Fail closed when loaded bindings exist and the target config cannot be parsed cleanly.
      return true;
    }
    return Object.entries(deps).some(([depKey, entry]) => {
      const existing = this.loadedDeclBindings?.get(depKey);
      return Boolean(entry?.path && existing !== undefined && existing !== this.normalizePathForComparison(entry.path));
    });
  }

  private recordLoadedDeclBindings(arktsConfigPath: string): void {
    const deps = this.getDynamicDeclDependencies(arktsConfigPath);
    if (!deps) {
      return;
    }
    if (!this.loadedDeclBindings) {
      this.loadedDeclBindings = new Map<string, string>();
    }
    Object.entries(deps).forEach(([depKey, entry]) => {
      if (entry?.path) {
        this.loadedDeclBindings!.set(depKey, this.normalizePathForComparison(entry.path));
      }
    });
  }

  private isNewConfigSwitchAllowed(arktsConfigPath: string, normalizedConfig: string): boolean {
    if (this.loadedArkTsConfigs?.has(normalizedConfig)) {
      return true;
    }
    if (this.loadedArkTsConfigs && this.loadedArkTsConfigs.size >= Lsp.maxLoadedArkTsConfigsPerContext) {
      logger.info(
        `reached max cached ArkTsConfigs per context (${Lsp.maxLoadedArkTsConfigsPerContext}); falling back for ${arktsConfigPath}`
      );
      return false;
    }
    if (this.hasConflictingDeclBindings(arktsConfigPath)) {
      logger.info(`detected conflicting declaration dependency binding; falling back for ${arktsConfigPath}`);
      return false;
    }
    return true;
  }

  private switchContextArkTsConfig(context: KNativePointer, arktsConfigPath: string): boolean {
    if (!this.hasArkTsConfigSwitchSupport() || !arktsConfigPath) {
      return false;
    }
    const normalizedConfig = this.normalizePathForComparison(arktsConfigPath);
    if (!this.isNewConfigSwitchAllowed(arktsConfigPath, normalizedConfig)) {
      return false;
    }
    try {
      const ret = global.es2pandaPublic._SwitchArkTsConfig(context, arktsConfigPath);
      if (ret !== 0) {
        return false;
      }
      if (!this.loadedArkTsConfigs) {
        this.loadedArkTsConfigs = new Set<string>();
      }
      this.loadedArkTsConfigs.add(normalizedConfig);
      this.recordLoadedDeclBindings(arktsConfigPath);
      this.configSwitchCount = (this.configSwitchCount ?? 0) + 1;
      return true;
    } catch (error) {
      logger.warn(`failed to switch arktsconfig to ${arktsConfigPath}: ${String(error)}`);
      return false;
    }
  }

  private wasCompiledUnderDifferentConfig(fileName: string, targetArkTsConfig: string): boolean {
    const prevConfig = this.compiledFileConfigs?.get(fileName);
    return prevConfig !== undefined && !this.hasSameArkTsConfig(prevConfig, targetArkTsConfig);
  }

  private recordCompiledFileConfig(fileName: string, arktsConfigPath: string): void {
    // Shared static SDK declarations do not belong to any module config: they are preserved across
    // in-place config switches, so stamping them with the active module config would force recompiles.
    if (this.isSharedStaticDeclFile(fileName)) {
      return;
    }
    if (!this.compiledFileConfigs) {
      this.compiledFileConfigs = new Map<string, string>();
    }
    this.compiledFileConfigs.set(fileName, arktsConfigPath);
  }

  private withTemporaryFileCacheForQuery<T>(
    fileName: string,
    query: (fileCache: mainFileCache) => T | undefined
  ): T | undefined {
    let fileSource: string;
    try {
      fileSource = this.getFileSource(fileName);
    } catch (error) {
      logger.error('failed to read file for query context', error);
      return undefined;
    }

    const [cfg, ctx] = this.createContextForCrossModule(fileName, true, fileSource) ?? [];
    if (!cfg || !ctx) {
      return undefined;
    }

    const fileCache: mainFileCache = {
      fileContent: fileSource,
      fileConfig: cfg,
      fileContext: ctx,
      fileHash: this.computeContentHash(fileSource),
      arktsConfigPath: this.getArkTsConfigPath(fileName, true)
    };
    this.tryBuildSymbolReferenceIndexWithExternal(fileName, ctx);
    try {
      return query(fileCache);
    } finally {
      this.destroyContext(cfg, ctx);
    }
  }

  private ensureFileCacheForQuery(fileName: string, forceRecompile: boolean = false): mainFileCache | undefined {
    fileName = this.normalizeDriveLetter(fileName);
    const fileCache = this.filesMap.get(fileName);
    if (fileCache && fileCache.fileHash !== '' && !forceRecompile && !this.hasPendingInvalidationFor(fileName)) {
      return fileCache;
    }

    try {
      return this.prepareFileCache(fileName, { newDoc: this.getFileSource(fileName) }, true, forceRecompile);
    } catch (error) {
      logger.error('failed to prepare file cache for query', error);
      return undefined;
    }
  }

  private clearActiveContextState(): void {
    this.filesMap.clear();
    this.compiledFileHashes?.clear();
    this.pendingInvalidationRoots?.clear();
    this.compiledFileConfigs?.clear();
    this.loadedArkTsConfigs?.clear();
    this.loadedDeclBindings?.clear();
    this.configSwitchCount = 0;
    this.diagnosticFiles?.clear();
    this.diagnosticsOwnerFile = undefined;
  }

  private destroyCorruptedActiveContext(fileCache: mainFileCache): void {
    this.destroyContext(fileCache.fileConfig, fileCache.fileContext);
    this.clearActiveContextState();
  }

  private restoreFileCacheForQuery(fileName: string, fileCache: mainFileCache): boolean {
    fileName = this.normalizeDriveLetter(fileName);
    this.activeContextMutatedDuringRestore = false;
    this.invalidatePendingDependants(fileCache.fileContext, fileName);
    const ret = global.es2pandaPublic._IncrementalPrepareProgram(
      fileCache.fileContext,
      fileName,
      fileCache.fileContent,
      0
    );
    if (ret !== 0 && ret !== 1) {
      logger.error('restore file cache failed for ' + fileName + ', ret: ' + ret);
      return false;
    }
    this.activeContextMutatedDuringRestore = true;
    if (ret === 0) {
      this.diagnosticsOwnerFile = fileName;
      this.proceedPreparedContext(fileName, fileCache.fileContext, true);
      this.tryBuildSymbolReferenceIndexWithExternal(fileName, fileCache.fileContext);
      this.updateDiagnosticFilesForContext(fileName, fileCache.fileContext);
    }
    const effectiveHash = fileCache.fileHash || this.computeContentHash(fileCache.fileContent);
    this.recordCompilationState(fileName, effectiveHash, ret === 0);
    this.recordCompiledFileConfig(fileName, fileCache.arktsConfigPath);
    fileCache.fileHash = effectiveHash;
    this.filesMap.clear();
    this.filesMap.set(fileName, fileCache);
    this.activeContextMutatedDuringRestore = false;
    return true;
  }

  private restoreSwitchedQueryContext(activeFileEntry: [string, mainFileCache]): void {
    if (!this.switchContextArkTsConfig(activeFileEntry[1].fileContext, activeFileEntry[1].arktsConfigPath)) {
      this.destroyCorruptedActiveContext(activeFileEntry[1]);
      return;
    }
    let restored = false;
    try {
      restored = this.restoreFileCacheForQuery(activeFileEntry[0], activeFileEntry[1]);
    } finally {
      this.activeContextMutatedDuringRestore = false;
      if (!restored) {
        this.destroyCorruptedActiveContext(activeFileEntry[1]);
      }
    }
  }

  private withSwitchedConfigFileCacheForQuery<T>(
    activeFileEntry: [string, mainFileCache],
    fileName: string,
    targetArkTsConfig: string,
    query: (fileCache: mainFileCache) => T | undefined,
    forceRecompile: boolean,
    shouldRestoreActiveFile: boolean
  ): T | undefined {
    let fileSource: string;
    try {
      fileSource = this.getFileSource(fileName);
    } catch (error) {
      logger.error('failed to read file for query context', error);
      return undefined;
    }
    if (!this.switchContextArkTsConfig(activeFileEntry[1].fileContext, targetArkTsConfig)) {
      // Fallback for older native libraries without switchArkTsConfig support:
      // isolate cross-module queries from the active cache in a temporary context.
      return this.withTemporaryFileCacheForQuery(fileName, query);
    }
    let preparedCache: mainFileCache | undefined = undefined;
    try {
      const hash = this.computeContentHash(fileSource);
      preparedCache = this.prepareFileCacheFromActiveContext(
        fileName,
        fileSource,
        hash,
        forceRecompile,
        targetArkTsConfig
      );
      if (!preparedCache) {
        return undefined;
      }
      return query(preparedCache);
    } finally {
      this.activeContextMutatedDuringPrepare = false;
      if (shouldRestoreActiveFile) {
        this.restoreSwitchedQueryContext(activeFileEntry);
      } else if (preparedCache === undefined) {
        this.rollbackSwitchedActiveCache(activeFileEntry[0], activeFileEntry[1]);
      }
    }
  }

  private withFileCacheForQuery<T>(
    filename: String | string,
    query: (fileCache: mainFileCache) => T | undefined,
    forceRecompile: boolean = false
  ): T | undefined {
    this.lastQueryTimestamp = Date.now();
    // Every language service call counts as user interaction: the idle recycle must not
    // fire while the user keeps navigating (quick info, go to definition) without
    // editing, so the timer is re-armed here as well - idle means neither edits nor
    // queries.
    this.scheduleIdleContextRecycle();
    // A declaration edited since the last query still holds the context-side refresh in the
    // staged batch: run it before serving so the active context never observes a program
    // table entry in the dropped state and every query (diagnostics included) reflects the
    // latest editor content of the declarations.
    if (this.pendingDeclIndexByPath.size > 0) {
      this.flushPendingDeclIndex();
    }
    const fileName = this.normalizeDriveLetter(filename.valueOf());
    const activeFileEntry = Array.from(this.filesMap.entries())[0];
    const shouldRestoreActiveFile = activeFileEntry !== undefined && activeFileEntry[0] !== fileName;

    const targetModuleArkTsConfig =
      this.getModuleInfo(fileName)?.arktsConfigFile ?? this.getDeclArkTsConfigFile(fileName);
    if (
      activeFileEntry !== undefined &&
      targetModuleArkTsConfig !== undefined &&
      !this.hasSameArkTsConfig(activeFileEntry[1].arktsConfigPath, targetModuleArkTsConfig)
    ) {
      return this.withSwitchedConfigFileCacheForQuery(
        activeFileEntry,
        fileName,
        targetModuleArkTsConfig,
        query,
        forceRecompile,
        shouldRestoreActiveFile
      );
    }

    try {
      const fileCache = this.ensureFileCacheForQuery(fileName, forceRecompile);
      if (!fileCache) {
        return undefined;
      }
      return query(fileCache);
    } finally {
      this.finalizeSameConfigQuery(activeFileEntry, shouldRestoreActiveFile);
    }
  }

  private finalizeSameConfigQuery(
    activeFileEntry: [string, mainFileCache] | undefined,
    shouldRestoreActiveFile: boolean
  ): void {
    const mutatedDuringPrepare = this.activeContextMutatedDuringPrepare;
    this.activeContextMutatedDuringPrepare = false;
    if (activeFileEntry === undefined) {
      return;
    }
    if (!shouldRestoreActiveFile) {
      if (mutatedDuringPrepare) {
        this.destroyCorruptedActiveContext(activeFileEntry[1]);
      }
      return;
    }
    let restored = false;
    try {
      restored = this.restoreFileCacheForQuery(activeFileEntry[0], activeFileEntry[1]);
    } finally {
      const contextCorrupted = mutatedDuringPrepare || this.activeContextMutatedDuringRestore;
      this.activeContextMutatedDuringRestore = false;
      if (!restored && contextCorrupted) {
        this.destroyCorruptedActiveContext(activeFileEntry[1]);
      }
    }
  }

  private rollbackSwitchedActiveCache(activeFilePath: string, activeFileCache: mainFileCache): void {
    this.activeContextMutatedDuringPrepare = false;
    if (!this.switchContextArkTsConfig(activeFileCache.fileContext, activeFileCache.arktsConfigPath)) {
      this.destroyCorruptedActiveContext(activeFileCache);
      return;
    }
    let restored = false;
    try {
      restored = this.restoreFileCacheForQuery(activeFilePath, activeFileCache);
    } catch (error) {
      logger.warn(`failed to restore active cache after switch rollback: ${String(error)}`);
    } finally {
      this.activeContextMutatedDuringRestore = false;
    }
    if (!restored) {
      this.destroyCorruptedActiveContext(activeFileCache);
    }
  }

  private switchOrRecreateActiveCache(
    activeFilePath: string,
    activeFileCache: mainFileCache,
    fileName: string,
    fileSource: string,
    hash: string,
    preferModuleArkTsConfig: boolean,
    targetArkTsConfig: string
  ): mainFileCache | undefined {
    if (this.switchContextArkTsConfig(activeFileCache.fileContext, targetArkTsConfig)) {
      let prepared: mainFileCache | undefined = undefined;
      try {
        prepared = this.prepareFileCacheFromActiveContext(fileName, fileSource, hash, true, targetArkTsConfig);
      } finally {
        if (prepared === undefined) {
          this.rollbackSwitchedActiveCache(activeFilePath, activeFileCache);
        }
      }
      return prepared;
    }
    this.destroyCorruptedActiveContext(activeFileCache);
    const newCache = this.createFileCache(fileName, fileSource, hash, preferModuleArkTsConfig);
    // createFileCache compiles the file into a bare context: the dependency
    // programs stay unregistered in its external sources and the checker's
    // export/import caches stay unprepared (both are only done by the
    // incremental prepare), so every codefix query re-derives that work until
    // an edit runs the prepare. Prepare here so switching modules leaves the
    // context as warm as after an edit (mirroring rebuildActiveContext).
    if (newCache !== undefined) {
      const prepared = this.prepareFileCacheFromActiveContext(fileName, fileSource, hash, true);
      return prepared ?? newCache;
    }
    return newCache;
  }

  private prepareFileCache(
    fileName: string,
    fileContent: TextDocumentChangeInfo,
    preferModuleArkTsConfig: boolean = false,
    forceRecompile: boolean = false
  ): mainFileCache | undefined {
    fileName = this.normalizeDriveLetter(fileName);
    if (!fs.existsSync(fileName) || fs.statSync(fileName).isDirectory()) {
      return undefined;
    }

    const fileSource = fileContent.newDoc;
    const hash = this.computeContentHash(fileSource);
    const cachedFile = this.filesMap.get(fileName);
    const targetModuleArkTsConfig =
      this.getModuleInfo(fileName)?.arktsConfigFile ?? this.getDeclArkTsConfigFile(fileName);
    const targetArkTsConfig = this.getArkTsConfigPath(fileName, preferModuleArkTsConfig);
    if (
      cachedFile !== undefined &&
      cachedFile.fileHash === hash &&
      (targetModuleArkTsConfig === undefined ||
        this.hasSameArkTsConfig(cachedFile.arktsConfigPath, targetArkTsConfig)) &&
      !forceRecompile &&
      !this.hasPendingInvalidationFor(fileName)
    ) {
      return cachedFile;
    }

    if (this.filesMap.size === 1) {
      const [activeFilePath, activeFileCache] = Array.from(this.filesMap.entries())[0];
      const activeConfigMatches =
        targetModuleArkTsConfig === undefined ||
        this.hasSameArkTsConfig(activeFileCache.arktsConfigPath, targetArkTsConfig);
      if (!activeConfigMatches) {
        return this.switchOrRecreateActiveCache(
          activeFilePath,
          activeFileCache,
          fileName,
          fileSource,
          hash,
          preferModuleArkTsConfig,
          targetArkTsConfig
        );
      }
      return this.prepareFileCacheFromActiveContext(fileName, fileSource, hash, forceRecompile);
    }
    return this.createFileCache(fileName, fileSource, hash, preferModuleArkTsConfig);
  }

  private isUnderAnyModuleRoot(fileName: string): boolean {
    const moduleRootsByConfig = this.getArkTsConfigModuleRoots();
    for (const roots of moduleRootsByConfig.values()) {
      if (roots.some((root) => this.isPathUnderDirectory(root, fileName))) {
        return true;
      }
    }
    return false;
  }

  private isSharedStaticDeclFile(fileName: string): boolean {
    return (
      matchDeclSuffix(fileName) !== undefined &&
      !this.isDynamicDeclFile(fileName) &&
      this.getModuleInfo(fileName) === undefined &&
      !this.isUnderAnyModuleRoot(fileName)
    );
  }

  private shouldRecompileActiveProgram(
    fileName: string,
    hash: string,
    forceRecompile: boolean,
    effectiveArkTsConfig: string,
    isSharedStaticDecl: boolean
  ): boolean {
    const previousCompiledHash = this.compiledFileHashes.get(fileName);
    // An unknown compiled hash means we cannot prove the file is unchanged; treat it as changed.
    // Only shared static SDK declarations (.d.ets/.d.ats without module ownership) already loaded as
    // dependencies pass isChanged = false: native IncrementalPrepareProgram verifies
    // SourceCode() == incomingSource and reuses the AST without reverse invalidation across the SDK graph.
    // Project-local declarations keep the full check so their diagnostics stay accurate.
    const isChanged = previousCompiledHash === undefined ? !isSharedStaticDecl : previousCompiledHash !== hash;
    const configMismatch =
      !isSharedStaticDecl && this.wasCompiledUnderDifferentConfig(fileName, effectiveArkTsConfig);
    return forceRecompile || isChanged || configMismatch || this.diagnosticFiles.has(fileName);
  }

  private prepareFileCacheFromActiveContext(
    fileName: string,
    fileSource: string,
    hash: string,
    forceRecompile: boolean = false,
    targetArkTsConfig?: string
  ): mainFileCache | undefined {
    fileName = this.normalizeDriveLetter(fileName);
    this.activeContextMutatedDuringPrepare = false;
    const [, activeFileCache] = Array.from(this.filesMap.entries())[0];
    this.invalidatePendingDependants(activeFileCache.fileContext, fileName);

    const effectiveArkTsConfig = targetArkTsConfig ?? activeFileCache.arktsConfigPath;
    const isSharedStaticDecl = this.isSharedStaticDeclFile(fileName);
    const shouldRecompile = this.shouldRecompileActiveProgram(
      fileName,
      hash,
      forceRecompile,
      effectiveArkTsConfig,
      isSharedStaticDecl
    );
    const ret = global.es2pandaPublic._IncrementalPrepareProgram(
      activeFileCache.fileContext,
      fileName,
      fileSource,
      shouldRecompile ? 1 : 0
    );
    if (ret !== 0 && ret !== 1) {
      logger.error('incremental update failed for ' + fileName + ', ret: ' + ret);
      return undefined;
    }
    this.activeContextMutatedDuringPrepare = true;
    if (ret === 0) {
      this.diagnosticsOwnerFile = fileName;
      this.proceedPreparedContext(fileName, activeFileCache.fileContext, true);
      this.tryBuildSymbolReferenceIndexWithExternal(fileName, activeFileCache.fileContext);
      this.updateDiagnosticFilesForContext(fileName, activeFileCache.fileContext);
    }

    this.recordCompilationState(fileName, hash, ret === 0);
    this.recordCompiledFileConfig(fileName, effectiveArkTsConfig);
    const updatedFileCache = {
      fileContent: fileSource,
      fileConfig: activeFileCache.fileConfig,
      fileContext: activeFileCache.fileContext,
      fileHash: hash,
      arktsConfigPath: effectiveArkTsConfig
    };
    this.filesMap.clear();
    this.filesMap.set(fileName, updatedFileCache);
    this.activeContextMutatedDuringPrepare = false;
    return updatedFileCache;
  }

  private createFileCache(
    fileName: string,
    fileSource: string,
    hash: string,
    preferModuleArkTsConfig: boolean
  ): mainFileCache | undefined {
    // Query misses should use the target file's module config before any global ARKTSCONFIG.
    const [cfg, ctx] = preferModuleArkTsConfig
      ? this.createContextForCrossModule(fileName, true, fileSource) ?? []
      : this.createContext(fileName, true, fileSource) ?? [];
    if (!cfg || !ctx) {
      return undefined;
    }

    const arktsConfigPath = this.getArkTsConfigPath(fileName, preferModuleArkTsConfig);
    this.tryBuildSymbolReferenceIndexWithExternal(fileName, ctx);
    this.diagnosticsOwnerFile = fileName;
    this.loadedArkTsConfigs = new Set([this.normalizePathForComparison(arktsConfigPath)]);
    this.loadedDeclBindings = new Map();
    this.configSwitchCount = 0;
    this.recordLoadedDeclBindings(arktsConfigPath);
    this.compiledFileHashes?.clear();
    this.compiledFileConfigs?.clear();
    this.recordCompilationState(fileName, hash, false);
    this.recordCompiledFileConfig(fileName, arktsConfigPath);
    const newFileCache = {
      fileContent: fileSource,
      fileConfig: cfg,
      fileContext: ctx,
      fileHash: hash,
      arktsConfigPath
    };
    this.filesMap.set(fileName, newFileCache);
    return newFileCache;
  }

  private discardStaleClosedFileProgram(
    activeFileContext: KNativePointer,
    fileName: string,
    diskContent: string,
    fileCache?: mainFileCache
  ): void {
    this.invalidateDependantsByRoot(activeFileContext, fileName);
    global.es2pandaPublic._DeleteProgramForFile(activeFileContext, fileName);
    this.compiledFileHashes?.delete(fileName);
    this.compiledFileConfigs?.delete(fileName);
    this.diagnosticFiles?.delete(fileName);
    if (fileCache !== undefined) {
      fileCache.fileContent = diskContent;
      fileCache.fileHash = '';
      this.pendingInvalidationRoots?.delete(fileName);
    } else {
      this.pendingInvalidationRoots?.add(fileName);
    }
  }

  private syncClosedFileWithDisk(fileName: string, fileCache: mainFileCache | undefined): boolean {
    let diskContent: string;
    try {
      if (!fs.existsSync(fileName) || fs.statSync(fileName).isDirectory()) {
        return false;
      }
      diskContent = fs.readFileSync(fileName, 'utf8').replace(/\r\n/g, '\n');
    } catch (error) {
      return false;
    }
    const activeFileCache = fileCache ?? Array.from(this.filesMap.values())[0];
    if (activeFileCache === undefined) {
      return true;
    }
    const diskHash = this.computeContentHash(diskContent);
    const compiledHash = this.compiledFileHashes?.get(fileName);
    const activeHashMismatch = fileCache !== undefined && fileCache.fileHash !== diskHash;
    const compiledHashMismatch = compiledHash !== undefined && compiledHash !== diskHash;
    if (activeHashMismatch || compiledHashMismatch) {
      this.discardStaleClosedFileProgram(activeFileCache.fileContext, fileName, diskContent, fileCache);
    }
    return true;
  }

  deleteFromFilesMap(fileName: string): void {
    fileName = this.normalizeDriveLetter(fileName);
    this.inMemoryFileContents?.delete(fileName);
    this.pendingInitialDiagnosticFiles?.delete(fileName);
    const fileCache = this.filesMap.get(fileName);
    if (this.syncClosedFileWithDisk(fileName, fileCache)) {
      if (this.filesMap.size > 0) {
        this.scheduleIdleContextRecycle();
      }
      return;
    }
    if (fileCache) {
      this.destroyContext(fileCache.fileConfig, fileCache.fileContext);
      this.filesMap.delete(fileName);
      if (this.filesMap.size === 0) {
        this.clearIdleRecycleTimer();
        this.clearActiveContextState();
      }
    }
  }

  private tryBuildSymbolReferenceIndex(filePath: string, context: KNativePointer): void {
    try {
      const ret = global.es2panda._buildSymbolReferenceIndexForContext(context);
      if (!ret) {
        logger.warn(`build symbol reference index failed for ${filePath}`);
      }
    } catch (error) {
      logger.warn(`build symbol reference index exception for ${filePath}: ${String(error)}`);
    }
  }

  // The external build also indexes the imported declaration programs (including the
  // static / dynamic SDK declaration files), so references inside them are reported by
  // the index-based reference queries. Runs when a file program is (re)introduced into
  // a context - first cache entry, incremental re-introduction, cross-module temporary
  // context - so the declaration content enters the index once per introduction instead
  // of being rebuilt on every reference query.
  private tryBuildSymbolReferenceIndexWithExternal(filePath: string, context: KNativePointer): void {
    try {
      if (global.es2panda && typeof global.es2panda._buildSymbolReferenceIndexForContextWithExternal === 'function') {
        const ret = global.es2panda._buildSymbolReferenceIndexForContextWithExternal(context);
        if (!ret) {
          logger.warn(`build symbol reference index with external failed for ${filePath}`);
        }
      }
    } catch (error) {
      logger.warn(`build symbol reference index with external exception for ${filePath}: ${String(error)}`);
    }
  }

  private tryRemoveSymbolReferenceIndex(filePath: string): void {
    try {
      global.es2panda._removeSymbolReferenceIndexForFile(filePath);
    } catch (error) {
      logger.warn(`remove symbol reference index exception for ${filePath}: ${String(error)}`);
    }
  }

  private getFileSource(filePath: string): string {
    filePath = this.normalizeDriveLetter(filePath);
    const getSource =
      this.filesMap.get(filePath)?.fileContent ||
      this.inMemoryFileContents.get(filePath) ||
      this.getFileContent(filePath) ||
      fs.readFileSync(filePath, 'utf8');
    if (getSource === undefined) {
      logger.error('File content not found for path: ', filePath);
    }
    return getSource.replace(/\r\n/g, '\n');
  }

  private computeContentHash(fileSource: string): string {
    return createHash(fileSource.replace(/\r\n/g, '\n'));
  }

  private recordCompilationState(
    fileName: string,
    hash: string,
    didRecompile: boolean = false
  ): void {
    const previousHash = this.compiledFileHashes.get(fileName);
    if (didRecompile && previousHash !== hash) {
      if (!this.pendingInvalidationRoots) {
        this.pendingInvalidationRoots = new Set<string>();
      }
      this.pendingInvalidationRoots.add(fileName);
    }

    this.compiledFileHashes.set(fileName, hash);
  }

  private shouldRefreshDiagnosticsFor(fileName: string): boolean {
    return (
      (this.pendingInitialDiagnosticFiles?.has(fileName) ?? false) ||
      ((this.diagnosticFiles?.has(fileName) ?? false) && this.diagnosticsOwnerFile !== fileName)
    );
  }

  private hasPendingInvalidationFor(targetFilePath: string): boolean {
    if (!this.pendingInvalidationRoots || this.pendingInvalidationRoots.size === 0) {
      return false;
    }
    for (const root of Array.from(this.pendingInvalidationRoots)) {
      if (root !== targetFilePath) {
        return true;
      }
    }
    return false;
  }

  private invalidatePendingDependants(context: KNativePointer, targetFilePath: string): void {
    if (!this.pendingInvalidationRoots || this.pendingInvalidationRoots.size === 0) {
      return;
    }

    for (const root of Array.from(this.pendingInvalidationRoots)) {
      if (root === targetFilePath) {
        continue;
      }
      this.invalidateDependantsByRoot(context, root);
      this.pendingInvalidationRoots.delete(root);
    }
  }

  private invalidateDependantsByRoot(
    context: KNativePointer,
    rootFilePath: string
  ): void {
    const ret = global.es2pandaPublic._DeleteDependantProgramsForFiles(context, rootFilePath);
    if (ret !== 0) {
      logger.warn(`batch delete dependant programs failed, ret=${ret}`);
    }
  }

  private markDiagnosticFile(fileName: string, diagnostics: LspDiagsNode): void {
    if (fileName && diagnostics.diagnostics.length > 0) {
      this.diagnosticFiles.add(fileName);
    }
  }

  private updateDiagnosticFilesForContext(fileName: string, context: KNativePointer): void {
    if (!fileName) {
      return;
    }

    this.diagnosticsOwnerFile = fileName;
    this.diagnosticFiles.delete(fileName);
    const semanticDiagnostics = new LspDiagsNode(global.es2panda._getSemanticDiagnostics(context));
    const syntacticDiagnostics = new LspDiagsNode(global.es2panda._getSyntacticDiagnostics(context));
    if (semanticDiagnostics.diagnostics.length > 0 || syntacticDiagnostics.diagnostics.length > 0) {
      this.diagnosticFiles.add(fileName);
    }
  }

  private proceedPreparedContext(filePath: string, context: KNativePointer, processToCheck: boolean = true): void {
    const packageName = this.getModuleInfo(filePath)?.packageName;
    const buildConfig = packageName ? this.buildConfigs[packageName] : this.defaultBuildConfig;
    const pluginDriver = PluginDriver.getInstance();
    pluginDriver.initPlugins(buildConfig);
    const pluginContext = pluginDriver.getPluginContext();
    pluginContext.setCodingFilePath(filePath);
    pluginContext.setProjectConfig(buildConfig);
    pluginContext.setContextPtr(context);

    this.lspDriverHelper.proceedToState(Es2pandaContextState.ES2PANDA_STATE_PARSED, context);
    PluginDriver.getInstance().runPluginHook(PluginHook.PARSED);

    if (processToCheck) {
      this.lspDriverHelper.proceedToState(Es2pandaContextState.ES2PANDA_STATE_CHECKED, context);
      PluginDriver.getInstance().runPluginHook(PluginHook.CHECKED);
    }
  }

  private createContext(
    filename: String,
    processToCheck: boolean = true,
    fileSource?: string,
    preferModuleArkTsConfig: boolean = false
  ): [Config, KNativePointer] | undefined {
    return this.createContextByArkTsConfigPriority(filename, processToCheck, fileSource, preferModuleArkTsConfig);
  }

  private createContextForCrossModule(
    filename: String,
    processToCheck: boolean = true,
    fileSource?: string
  ): [Config, KNativePointer] | undefined {
    return this.createContextByArkTsConfigPriority(
      filename,
      processToCheck,
      fileSource,
      Object.keys(this.buildConfigs).length > 1
    );
  }

  private createContextByArkTsConfigPriority(
    filename: String,
    processToCheck: boolean,
    fileSource: string | undefined,
    preferModuleArkTsConfig: boolean
  ): [Config, KNativePointer] | undefined {
    const filePath = this.normalizeDriveLetter(path.resolve(filename.valueOf()));
    const arktsconfig = this.getArkTsConfigPath(filePath, preferModuleArkTsConfig);

    const ets2pandaCmd = [...ets2pandaCmdPrefix, arktsconfig, ...LSP_OPTIONS];
    const localCfg = this.lspDriverHelper.createCfg(ets2pandaCmd, filePath, this.pandaLibPath);
    // The empty string is a provided source (a cleared editor buffer): only an absent
    // argument may fall back to the file content, otherwise the disk text would leak back
    // in and re-register the exports the refresh has just dropped.
    const source = fileSource !== undefined ? fileSource : this.getFileSource(filePath);

    const localCtx = this.lspDriverHelper.createCtx(source, filePath, localCfg, this.globalContextPtr, false, true);
    try {
      this.proceedPreparedContext(filePath, localCtx, processToCheck);
      // A failed config can leave a context without a program even after ProceedToState
      // returns. Neither external indexing nor definition lookup can use that context.
      // Keep contexts with diagnostic errors if they still have a recoverable AST.
      const program = global.es2panda._ContextProgram(localCtx);
      if (program !== nullptr && global.es2panda._getProgramAst(localCtx) !== nullptr) {
        return [localCfg, localCtx];
      }
      const missing = program === nullptr ? 'program' : 'AST';
      const state = global.es2pandaPublic._ContextState(localCtx);
      logger.error(`Missing ${missing} for ${filePath} (state=${state}, config=${arktsconfig})`);
    } catch (error) {
      this.lspDriverHelper.destroyContext(localCtx);
      this.lspDriverHelper.destroyConfig(localCfg);
      logger.error(`create context error for ${filePath}`, error);
      return undefined;
    }
    this.destroyContext(localCfg, localCtx);
    return undefined;
  }

  private destroyContext(config: Config, context: KNativePointer): void {
    try {
      PluginDriver.getInstance().runPluginHook(PluginHook.CLEAN);
    } finally {
      this.lspDriverHelper.destroyContext(context);
      this.lspDriverHelper.destroyConfig(config);
    }
  }

  private generateDeclFileByContext(ctx: KNativePointer, filePath: string): void {
    const moduleInfo = this.moduleInfos[filePath];
    const modulePath: string = path.relative(moduleInfo.moduleRootPath, filePath);
    // A '.ats' static source declares under the current '.d.ats' naming; legacy '.ets'
    // sources keep '.d.ets' so existing consumers and manifests stay resolvable.
    const declSuffix = filePath.endsWith(ATS_SUFFIX) ? DECL_ATS_SUFFIX : DECL_ETS_SUFFIX;
    const declEtsOutputPath: string = changeDeclgenFileExtension(
      path.join(moduleInfo.declgenV1OutPath!, modulePath),
      declSuffix
    );
    this.declFileMap[declEtsOutputPath] = filePath;
    ensurePathExists(declEtsOutputPath);
    const declgen = global.es2pandaPublic._CreateTsDeclgen(ctx, 1,
      passStringArray([filePath]),
      passStringArray([declEtsOutputPath]),
      passStringArray(['']), 1, 0, passString(''), 1
    );
    try {
      global.es2pandaPublic._GenerateTsDeclarationsAfterParsed(declgen);
      this.lspDriverHelper.proceedToState(Es2pandaContextState.ES2PANDA_STATE_CHECKED, ctx);
      PluginDriver.getInstance().runPluginHook(PluginHook.CHECKED);
      global.es2pandaPublic._GenerateTsDeclarationsAfterCheck(declgen);
      global.es2pandaPublic._WriteTsDeclarations(declgen);
    }
    finally {
      global.es2pandaPublic._DestroyTsDeclgen(declgen);
    }
  }

  private generateDeclFile(filePath: string): void {
    const fileSource = this.getFileSource(filePath);
    if (getFileLanguageVersion(filePath, fileSource) === LANGUAGE_VERSION.ARKTS_1_2) {
      const fileCache = this.filesMap.get(this.normalizeDriveLetter(filePath));
      if (fileCache) {
        this.generateDeclFileByContext(fileCache.fileContext, filePath);
      } else {
        const [cfg, ctx] = this.createContext(filePath, false) ?? [];
        if (!cfg || !ctx) {
          return;
        }
        try {
          this.generateDeclFileByContext(ctx, filePath);
        } finally {
          this.destroyContext(cfg, ctx);
        }
      }
    }
  }

  private initDeclFile(ctx: KNativePointer): void {
    for (const filePath of Object.keys(this.moduleInfos)) {
      this.generateDeclFileByContext(ctx, filePath);
    }
  }

  updateDeclFile(filePath: string): void {
    if (!Object.prototype.hasOwnProperty.call(this.moduleInfos, filePath)) {
      return;
    }
    this.generateDeclFile(filePath);
  }

  getOffsetByColAndLine(filename: String, line: number, column: number): number {
    const sourceCode = this.getFileSource(filename.valueOf());
    const utf16Offset = TextPositionUtils.lineAndColumnToUtf16Offset(sourceCode, line, column);
    if (utf16Offset === undefined) {
      throw new Error('Failed to convert line and column to UTF-16 offset');
    }
    return utf16Offset;
  }

  getColAndLineByOffset(filename: String, offset: number): LspSourceLocation {
    const sourceCode = this.getFileSource(filename.valueOf());
    const codePointOffset = TextPositionUtils.utf16OffsetToCodePointOffset(sourceCode, offset);
    if (codePointOffset === undefined) {
      throw new Error('Failed to convert UTF-16 offset to code point offset');
    }
    const location = new LspSourceLocation(
      global.es2panda._getColAndLineByOffset(sourceCode, codePointOffset)
    );
    const utf16Column = TextPositionUtils.codePointColumnToUtf16Column(
      sourceCode,
      location.line,
      location.column
    );
    if (utf16Column === undefined) {
      throw new Error('Failed to convert code point column to UTF-16 column');
    }
    location.column = utf16Column;
    return location;
  }

  private convertTextSpanToUtf16(source: string, span: TextSpan): void {
    const start = TextPositionUtils.codePointOffsetToUtf16Offset(source, span.start);
    const end = TextPositionUtils.codePointOffsetToUtf16Offset(source, span.start + span.length);
    if (start === undefined || end === undefined) {
      throw new Error('Failed to convert text span to UTF-16 offsets');
    }
    span.start = start;
    span.length = end - start;
  }

  private getDefinitionFromFileCache(filename: String, offset: number): LspDefinitionData | undefined {
    return this.withFileCacheForQuery(filename, (fileCache) => {
      const codePointOffset = TextPositionUtils.utf16OffsetToCodePointOffset(fileCache.fileContent, offset);
      if (codePointOffset === undefined) {
        return undefined;
      }
      const ptr = global.es2panda._getDefinitionAtPosition(fileCache.fileContext, codePointOffset);
      const result = new LspDefinitionData(ptr);
      const nodeInfoPosition = result.start === 0 && result.length === 0 ? MODULE_DEFINITION_POSITION : result.start;
      const nodeInfo = this.getNodeInfos(filename, result.fileName, nodeInfoPosition, fileCache.fileContext);
      if (nodeInfo !== undefined && nodeInfo.length > 0) {
        result.nodeInfos = nodeInfo;
      }
      return result;
    });
  }

  private prepareReferenceResult(
    filename: String,
    reference: LspReferenceData,
    activeContext?: KNativePointer,
    tempDeclContexts?: Map<string, [Config, KNativePointer] | null>
  ): void {
    const nodeInfo = this.getNodeInfos(filename, reference.fileName, reference.start, activeContext, tempDeclContexts);
    if (nodeInfo !== undefined && nodeInfo.length > 0) {
      reference.nodeInfos = nodeInfo;
    }
    this.convertTextSpanToUtf16(this.getFileSource(reference.fileName.valueOf()), reference);
  }

  // The key must carry the defining file: a name:kind:arity chain alone is not unique
  // across declaration files (two kits may each declare a same-named symbol), and a
  // file-less key would let one file's entry serve a query about another file's symbol.
  private buildNodeInfoChainKey(fileName: String, nodeInfos: NodeInfo[]): string {
    return `${fileName.valueOf().replace(/\\/g, '/')}|` +
      nodeInfos.map((info) => `${info.name}:${info.kind}:${info.paramNumber ?? -1}`).join('|');
  }

  private rememberNodeInfoSymbolId(
    nodeInfos: NodeInfo[],
    context: KNativePointer,
    fileName: String,
    start: number
  ): void {
    const native = global.es2panda;
    if (nodeInfos.length === 0 || !native._getSymbolIdAtPosition || !native._getDefinitionDataBySymbolId ||
      native._getSymbolIdAtPosition === Es2pandaNativeModule.prototype._getSymbolIdAtPosition ||
      native._getDefinitionDataBySymbolId === Es2pandaNativeModule.prototype._getDefinitionDataBySymbolId) {
      return;
    }
    try {
      const symbolId = global.es2panda._getSymbolIdAtPosition(context, fileName, start);
      if (!symbolId) {
        return;
      }
      if (this.nodeInfoOriginMemo.size >= Lsp.NODE_INFO_ORIGIN_MEMO_LIMIT) {
        this.nodeInfoOriginMemo.clear();
      }
      this.nodeInfoOriginMemo.set(this.buildNodeInfoChainKey(fileName, nodeInfos), symbolId);
    } catch (error) {
      logger.warn(`getSymbolIdAtPosition failed: ${String(error)}`);
    }
  }

  private getAtPositionByNodeInfosFromIndex(
    fileName: String,
    nodeInfos: NodeInfo[],
    type: 'definition' | 'reference' | 'renameLocation'
  ): LspDefinitionData | LspReferenceData | undefined {
    if (type === 'renameLocation') {
      return undefined;
    }
    const symbolId = this.nodeInfoOriginMemo.get(this.buildNodeInfoChainKey(fileName, nodeInfos));
    if (symbolId === undefined || !symbolId) {
      return undefined;
    }
    try {
      const ptr = global.es2panda._getDefinitionDataBySymbolId(symbolId);
      if (type === 'reference') {
        const reference = new LspReferenceData(ptr);
        return reference.fileName.valueOf().length === 0 || reference.length <= 0 ? undefined : reference;
      }
      const definition = new LspDefinitionData(ptr);
      return definition.fileName.valueOf().length === 0 || definition.length <= 0 ? undefined : definition;
    } catch (error) {
      logger.warn(`getDefinitionDataBySymbolId failed: ${String(error)}`);
      return undefined;
    }
  }

  private convertRenameLocationToUtf16(location: LspRenameLocation): void {
    const source = this.getFileSource(location.fileName);
    const start = TextPositionUtils.codePointOffsetToUtf16Offset(source, location.start);
    const end = TextPositionUtils.codePointOffsetToUtf16Offset(source, location.end);
    if (start === undefined || end === undefined) {
      throw new Error('Failed to convert rename location to UTF-16 offsets');
    }
    location.start = start;
    location.end = end;
  }

  private convertCodeFixActionsToUtf16(actions: CodeFixActionInfo[]): void {
    actions.forEach((action) => {
      action.changes.forEach((change) => {
        this.convertTextChangesToUtf16(change.fileName, change.textChanges);
      });
    });
  }

  private getTextChangeSource(filePath: string): string | undefined {
    filePath = this.normalizeDriveLetter(filePath);
    const cachedSource = this.filesMap.get(filePath)?.fileContent || this.inMemoryFileContents.get(filePath);
    if (cachedSource !== undefined) {
      return cachedSource.replace(/\r\n/g, '\n');
    }
    try {
      const providedSource = this.getFileContent(filePath);
      if (providedSource !== undefined) {
        return providedSource.replace(/\r\n/g, '\n');
      }
    } catch (error) {
      logger.debug(`Failed to get in-memory content for ${filePath}: ${String(error)}`);
    }
    if (fs.existsSync(filePath)) {
      return fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n');
    }
    return undefined;
  }

  private convertTextChangesToUtf16(fileName: String, textChanges: TextChange[]): string {
    const filePath = fileName.valueOf();
    const source = this.getTextChangeSource(filePath);
    if (source === undefined) {
      if (textChanges.some((change) => change.span.start !== 0 || change.span.length !== 0)) {
        throw new Error('Cannot convert non-empty text span for a new file');
      }
      return '';
    }
    textChanges.forEach((change) => this.convertTextSpanToUtf16(source, change.span));
    return source;
  }

  private applyTextChanges(source: string, textChanges: TextChange[]): string {
    const ordered = textChanges
      .map((change, index) => ({ change, index }))
      .sort((left, right) => left.change.span.start - right.change.span.start || left.index - right.index);
    let result = '';
    let cursor = 0;
    ordered.forEach(({ change }) => {
      if (change.span.start > source.length) {
        return;
      }
      const originalStart = change.span.start;
      const start = Math.max(originalStart, cursor);
      const end = originalStart + Math.min(change.span.length, source.length - originalStart);
      if (cursor < start) {
        result += source.slice(cursor, start);
      }
      result += change.newText.valueOf();
      cursor = Math.max(cursor, end);
    });
    return result + source.slice(cursor);
  }

  private convertDiagnosticsToUtf16(source: string, diagnostics: LspDiagsNode): void {
    diagnostics.diagnostics.forEach((diagnostic) => {
      if (diagnostic.range.start.line === 0 || diagnostic.range.end.line === 0) {
        return;
      }

      const start = TextPositionUtils.codePointColumnToUtf16Column(
        source,
        diagnostic.range.start.line,
        diagnostic.range.start.character
      );
      const end = TextPositionUtils.codePointColumnToUtf16Column(
        source,
        diagnostic.range.end.line,
        diagnostic.range.end.character
      );
      if (start === undefined || end === undefined) {
        throw new Error('Failed to convert diagnostic range to UTF-16 columns');
      }
      diagnostic.range.start.character = start;
      diagnostic.range.end.character = end;
    });
  }

  getDefinitionAtPosition(filename: String, offset: number, nodeInfos?: NodeInfo[]): LspDefinitionData | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getDefinitionAtPosition', this.perfMetricLogFilePath) : undefined;
    try {
      const definition = nodeInfos
        ? (this.getAtPositionByNodeInfos(filename, nodeInfos, 'definition') as LspDefinitionData | undefined)
        : this.getDefinitionFromFileCache(filename, offset);

      if (definition === undefined) {
        return undefined;
      }

      const definitionFileName = definition.fileName.valueOf();
      if (definitionFileName.length === 0) {
        return definition;
      }

      const source = this.getFileSource(definitionFileName);
      const start = TextPositionUtils.codePointOffsetToUtf16Offset(source, definition.start);
      const end = TextPositionUtils.codePointOffsetToUtf16Offset(source, definition.start + definition.length);
      if (start === undefined || end === undefined) {
        return undefined;
      }

      definition.start = start;
      definition.length = end - start;
      return definition;
    } catch (error) {
      logger.error('failed to getDefinitionAtPosition', error);
      return undefined;
    } finally {
      perfScope?.end();
    }
  }

  private getMergedCompileFiles(filename: String): string[] {
    const moduleInfo = this.moduleInfos[path.resolve(filename.valueOf())];
    return moduleInfo ? [...moduleInfo.compileFiles, ...moduleInfo.depModuleCompileFiles] : [];
  }

  private buildReverseModuleDeps(): Map<string, Set<string>> {
    const reverseDeps = new Map<string, Set<string>>();
    const ownerModulesByCompileFile = this.buildOwnerModulesByCompileFile(this.buildConfigs);
    for (const moduleName of Object.keys(this.buildConfigs)) {
      reverseDeps.set(moduleName, new Set());
    }
    for (const [moduleName, buildConfig] of Object.entries(this.buildConfigs)) {
      const depModuleNames = this.collectDependencyModuleNames(moduleName, buildConfig, ownerModulesByCompileFile);
      for (const depModuleName of depModuleNames) {
        reverseDeps.get(depModuleName)?.add(moduleName);
      }
    }
    return reverseDeps;
  }

  private areStringSetsEqual(first: string[], second: string[]): boolean {
    if (first.length !== second.length) {
      return false;
    }
    const left = new Set(first.map((item) => path.resolve(item)));
    if (left.size !== second.length) {
      return false;
    }
    for (const item of second) {
      if (!left.has(path.resolve(item))) {
        return false;
      }
    }
    return true;
  }

  private buildOwnerModulesByCompileFile(configs: Record<string, BuildConfig>): Map<string, Set<string>> {
    const ownersByFile = new Map<string, Set<string>>();
    for (const [moduleName, config] of Object.entries(configs)) {
      const compileFiles = config.compileFiles ?? [];
      for (const filePath of compileFiles) {
        const normalizedPath = path.resolve(filePath);
        let owners = ownersByFile.get(normalizedPath);
        if (!owners) {
          owners = new Set<string>();
          ownersByFile.set(normalizedPath, owners);
        }
        owners.add(moduleName);
      }
    }
    return ownersByFile;
  }

  private collectDependencyModuleNames(
    moduleName: string,
    config: BuildConfig | undefined,
    ownersByFile: Map<string, Set<string>>
  ): Set<string> {
    const dependencyModules = new Set<string>();
    if (!config) {
      return dependencyModules;
    }
    const depFiles = config.depModuleCompileFiles ?? [];
    for (const filePath of depFiles) {
      const depOwners = ownersByFile.get(path.resolve(filePath));
      if (!depOwners) {
        continue;
      }
      for (const depModuleName of depOwners) {
        if (depModuleName !== moduleName) {
          dependencyModules.add(depModuleName);
        }
      }
    }
    return dependencyModules;
  }

  private collectInvalidationRoots(
    prevConfigs: Record<string, BuildConfig>,
    nextConfigs: Record<string, BuildConfig>
  ): Set<string> {
    const roots = new Set<string>();
    const prevOwnersByFile = this.buildOwnerModulesByCompileFile(prevConfigs);
    const nextOwnersByFile = this.buildOwnerModulesByCompileFile(nextConfigs);
    const allModules = new Set<string>([...Object.keys(prevConfigs), ...Object.keys(nextConfigs)]);
    for (const moduleName of allModules) {
      const prev = prevConfigs[moduleName];
      const next = nextConfigs[moduleName];
      if (!prev || !next) {
        roots.add(moduleName);
        this.collectDependencyModuleNames(moduleName, prev, prevOwnersByFile).forEach((dep) => roots.add(dep));
        this.collectDependencyModuleNames(moduleName, next, nextOwnersByFile).forEach((dep) => roots.add(dep));
        continue;
      }
      const prevCompileFiles = prev.compileFiles ?? [];
      const nextCompileFiles = next.compileFiles ?? [];
      const prevDepModuleCompileFiles = prev.depModuleCompileFiles ?? [];
      const nextDepModuleCompileFiles = next.depModuleCompileFiles ?? [];
      const isCompileFilesChanged = !this.areStringSetsEqual(prevCompileFiles, nextCompileFiles);
      const isDepModuleCompileFilesChanged = !this.areStringSetsEqual(prevDepModuleCompileFiles, nextDepModuleCompileFiles);
      if (isCompileFilesChanged || isDepModuleCompileFilesChanged) {
        roots.add(moduleName);
        this.collectDependencyModuleNames(moduleName, prev, prevOwnersByFile).forEach((dep) => roots.add(dep));
        this.collectDependencyModuleNames(moduleName, next, nextOwnersByFile).forEach((dep) => roots.add(dep));
      }
    }
    return roots;
  }

  private collectReverseDependentsFromGraph(moduleName: string, graph: Map<string, Set<string>>): Set<string> {
    const visited = new Set<string>();
    const queue: string[] = [];
    const directDependents = graph.get(moduleName);
    if (directDependents) {
      queue.push(...directDependents);
    }
    for (let i = 0; i < queue.length; i++) {
      const current = queue[i];
      if (visited.has(current)) {
        continue;
      }
      visited.add(current);
      const next = graph.get(current);
      if (next) {
        queue.push(...next);
      }
    }
    return visited;
  }

  private invalidateReverseClosureCache(
    changedModules: Set<string>,
    prevReverseModuleDeps: Map<string, Set<string>>,
    nextReverseModuleDeps: Map<string, Set<string>>
  ): void {
    if (changedModules.size === 0 || this.reverseClosureCache.size === 0) {
      return;
    }
    const invalidateSet = new Set<string>();
    const graphs = [prevReverseModuleDeps, nextReverseModuleDeps];
    for (const moduleName of changedModules) {
      invalidateSet.add(moduleName);
      for (const graph of graphs) {
        const dependents = this.collectReverseDependentsFromGraph(moduleName, graph);
        dependents.forEach((name) => invalidateSet.add(name));
      }
    }
    invalidateSet.forEach((name) => this.reverseClosureCache.delete(name));
  }

  private collectReverseDependents(moduleName: string): Set<string> {
    const cached = this.reverseClosureCache.get(moduleName);
    if (cached) {
      return cached;
    }
    const visited = this.collectReverseDependentsFromGraph(moduleName, this.reverseModuleDeps);
    this.reverseClosureCache.set(moduleName, visited);
    return visited;
  }

  private getMergedCompileFilesCrossModule(filename: String): string[] {
    const curModuleInfo = this.moduleInfos[path.resolve(filename.valueOf())];
    if (!curModuleInfo || !Array.isArray(curModuleInfo.compileFiles)) {
      return [];
    }
    const resultSet = new Set<string>();
    curModuleInfo.compileFiles.forEach((file) => resultSet.add(file));
    if (Array.isArray(curModuleInfo.depModuleCompileFiles)) {
      curModuleInfo.depModuleCompileFiles.forEach((file) => resultSet.add(file));
    }

    const dependents = this.collectReverseDependents(curModuleInfo.packageName);
    dependents.forEach((dependentModuleName) => {
      const buildConfig = this.buildConfigs[dependentModuleName];
      if (!buildConfig) {
        return;
      }
      if (Array.isArray(buildConfig.compileFiles)) {
        buildConfig.compileFiles.forEach((file) => resultSet.add(file));
      }
      if (Array.isArray(buildConfig.depModuleCompileFiles)) {
        buildConfig.depModuleCompileFiles.forEach((file) => resultSet.add(file));
      }
    });

    return Array.from(resultSet);
  }

  getSemanticDiagnostics(filename: String): LspDiagsNode | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getSemanticDiagnostics', this.perfMetricLogFilePath) : undefined;
    const fileName = this.normalizeDriveLetter(filename.valueOf());
    const shouldRefreshDiagnostics = this.shouldRefreshDiagnosticsFor(fileName);
    const result = this.withFileCacheForQuery(fileName, (fileCache) => {
      try {
        const diagnostics = new LspDiagsNode(global.es2panda._getSemanticDiagnostics(fileCache.fileContext));
        this.convertDiagnosticsToUtf16(fileCache.fileContent, diagnostics);
        this.markDiagnosticFile(fileName, diagnostics);
        return diagnostics;
      } catch (error) {
        logger.error('failed to getSemanticDiagnostics by fileCache', error);
        return undefined;
      }
    }, shouldRefreshDiagnostics);
    if (result) {
      this.pendingInitialDiagnosticFiles.delete(fileName);
    }
    perfScope?.end();
    return result;
  }

  getCurrentTokenValue(filename: String, offset: number): string | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getCurrentTokenValue', this.perfMetricLogFilePath) : undefined;
    const result = this.withFileCacheForQuery(filename, (fileCache) => {
      try {
        return unpackString(global.es2panda._getCurrentTokenValue(fileCache.fileContext, offset));
      } catch (error) {
        logger.error('failed to getCurrentTokenValue by fileCache', error);
        return undefined;
      }
    });
    perfScope?.end();
    return result;
  }

  getImplementationAtPosition(filename: String, offset: number): LspDefinitionData | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getImplementationAtPosition', this.perfMetricLogFilePath) : undefined;
    const result = this.withFileCacheForQuery(filename, (fileCache) => {
      try {
        const codePointOffset = TextPositionUtils.utf16OffsetToCodePointOffset(fileCache.fileContent, offset);
        if (codePointOffset === undefined) {
          return undefined;
        }
        const definition = new LspDefinitionData(
          global.es2panda._getImplementationAtPosition(fileCache.fileContext, codePointOffset)
        );
        const definitionFileName = definition.fileName.valueOf();
        if (definitionFileName.length > 0) {
          const source = this.getFileSource(definitionFileName);
          const span = { start: definition.start, length: definition.length };
          this.convertTextSpanToUtf16(source, span);
          definition.start = span.start;
          definition.length = span.length;
        }
        return definition;
      } catch (error) {
        logger.error('failed to getImplementationAtPosition by fileCache', error);
        return undefined;
      }
    });
    perfScope?.end();
    return result;
  }

  getFileReferences(filename: String): LspReferenceData[] | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getFileReferences', this.perfMetricLogFilePath) : undefined;
    let searchFileCache = this.filesMap.get(this.normalizeDriveLetter(filename.valueOf()));
    let ptr: KPointer;
    const isWindows = typeof process !== 'undefined' && process.platform === 'win32';
    filename = isWindows ? filename.replace(/\//g, '\\') : filename;
    const resolvedFileName = path.resolve(filename.valueOf());
    if (searchFileCache) {
      try {
        ptr = global.es2panda._getFileReferences(resolvedFileName, searchFileCache.fileContext, false);
      } catch (error) {
        logger.error('failed to getFileReferences by fileCache', error);
        return;
      }
    } else {
      const [cfg, ctx] = this.createContextForCrossModule(filename) ?? [];
      if (!cfg || !ctx) {
        return;
      }
      try {
        global.es2panda._buildSymbolReferenceIndexForContextWithExternal(ctx);
        ptr = global.es2panda._getFileReferences(resolvedFileName, ctx, false);
      } catch (error) {
        logger.error('failed to getFileReferences', error);
        return;
      } finally {
        this.destroyContext(cfg, ctx);
      }
    }

    let result: LspReferenceData[] = [];
    let refs = new LspReferences(ptr);
    for (let i = 0; i < refs.referenceInfos.length; i++) {
      if (refs.referenceInfos[i].fileName !== '') {
        result.push(refs.referenceInfos[i]);
      }
    }
    perfScope?.end();
    return result;
  }

  // Collects the dynamic module names (`dynamic@ohos.xxx`) referenced by the file source.
  private collectDynamicImports(source: string): string[] {
    const dynamicImports: string[] = [];
    const pattern = /['"]dynamic@([^'"]+)['"]/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(source)) !== null) {
      dynamicImports.push(`dynamic@${match[1]}`);
    }
    return dynamicImports;
  }

  // The dynamic module names (`dynamic@ohos.xxx`) referenced by the given file, served from
  // the scan cache when the file content is unchanged.
  private getDynamicImports(fileName: string, source: string): string[] {
    const hash = this.computeContentHash(source);
    const cachedScan = this.dynamicImportScanCache.get(fileName);
    if (cachedScan !== undefined && cachedScan.hash === hash) {
      return cachedScan.imports;
    }
    const dynamicImports = this.collectDynamicImports(source);
    this.dynamicImportScanCache.set(fileName, { hash, imports: dynamicImports });
    return dynamicImports;
  }

  // The arktsconfig 'dependencies' section of the given config, served from the parse
  // cache; undefined when the config cannot be read or parsed.
  private getDynamicDeclDependencies(arktsConfigFile: string): Record<string, { path?: string; sourceFilePath?: string }> | undefined {
    const cachedDependencies = this.dynamicDeclDependenciesCache?.get(arktsConfigFile);
    if (cachedDependencies !== undefined) {
      return cachedDependencies;
    }
    try {
      const parsed = JSON5.parse(fs.readFileSync(arktsConfigFile, 'utf-8'));
      const dependencies = parsed?.compilerOptions?.dependencies ?? {};
      this.dynamicDeclDependenciesCache?.set(arktsConfigFile, dependencies);
      // The generator writes baseUrl = the module root; cache it from the same parse so
      // relative sourceFilePath resolution needs no moduleInfos scan or path guessing.
      const baseUrl = parsed?.compilerOptions?.baseUrl;
      if (typeof baseUrl === 'string' && baseUrl.length > 0) {
        this.arkTsConfigBaseUrls.set(arktsConfigFile, baseUrl);
      }
      return dependencies;
    } catch (error) {
      logger.warn(`failed to parse arktsconfig for dynamic decls: ${arktsConfigFile}`);
      return undefined;
    }
  }

  // Builds the symbol reference index of one dynamic SDK declaration file. Checked state
  // resolves the declaration scopes (GetOwner), which the index registration relies on. The
  // optional content serves the refresh flow, where the editor buffer may be ahead of disk.
  // A failed registration is recorded by content fingerprint and not retried for the same
  // content (see failedDeclIndexHashes); the first content change re-enables one attempt.
  private indexDynamicDeclFile(declPath: string, declContent?: string): void {
    let content = declContent;
    if (content === undefined) {
      try {
        content = fs.readFileSync(declPath, 'utf-8');
      } catch (error) {
        logger.warn(`failed to read dynamic decl ${declPath}: ${String(error)}`);
        return;
      }
    }
    const contentHash = this.computeContentHash(content);
    if (this.failedDeclIndexHashes.get(declPath) === contentHash) {
      return;
    }
    const [declFileCfg, declFileCtx] = this.createContext(declPath, true, declContent, true) ?? [];
    if (!declFileCfg || !declFileCtx) {
      this.failedDeclIndexHashes.set(declPath, contentHash);
      logger.warn(
        `create context failed for dynamic decl ${declPath}; skipping re-index until its content changes`
      );
      return;
    }
    try {
      global.es2panda._buildSymbolReferenceIndexForContext(declFileCtx);
      this.indexedDynamicDecls.add(declPath);
      this.failedDeclIndexHashes.delete(declPath);
    } catch (error) {
      this.failedDeclIndexHashes.set(declPath, contentHash);
      logger.warn(`build symbol reference index failed for dynamic decl ${declPath}: ${String(error)}`);
    } finally {
      this.destroyContext(declFileCfg, declFileCtx);
    }
  }

  // Reverse view of every module's arktsconfig dependencies: declaration file -> import keys.
  // The consumers resolve the declaration through these keys, and the static import cache on
  // the native side stores the declaration text under each of them.
  // Fills the reverse view with the import keys of one module's arktsconfig dependencies:
  // every dependency entry with a declaration path contributes its key to that declaration.
  // The keys are accumulated per declaration as a set: the same key may resolve through
  // several configs' aliases, and a duplicated entry would multiply the native refreshes.
  private collectDeclImportKeys(arktsConfigFile: string, importKeys: Map<string, Set<string>>): void {
    const dependencies = this.getDynamicDeclDependencies(arktsConfigFile);
    if (dependencies === undefined) {
      return;
    }
    Object.entries(dependencies).forEach(([importKey, entry]) => {
      if (!entry?.path) {
        return;
      }
      const declPath = path.resolve(entry.path);
      const keys = importKeys.get(declPath) ?? new Set<string>();
      keys.add(importKey);
      importKeys.set(declPath, keys);
    });
  }

  private getDynamicDeclImportKeys(): Map<string, Set<string>> {
    if (this.dynamicDeclImportKeys === undefined) {
      const importKeys = new Map<string, Set<string>>();
      this.getArkTsConfigFiles().forEach((arktsConfigFile) => {
        this.collectDeclImportKeys(arktsConfigFile, importKeys);
      });
      this.dynamicDeclImportKeys = importKeys;
    }
    return this.dynamicDeclImportKeys;
  }

  private getNormalizedDynamicDeclPaths(): Set<string> {
    const importKeys = this.getDynamicDeclImportKeys();
    // Recompute if invalidated or if tests/callers swapped dynamicDeclImportKeys directly.
    if (this.normalizedDynamicDeclPaths === undefined || this.normalizedDynamicDeclPathsSource !== importKeys) {
      const normalizedPaths = new Set<string>();
      importKeys.forEach((_, key) => {
        normalizedPaths.add(this.normalizePathForComparison(key));
      });
      this.normalizedDynamicDeclPaths = normalizedPaths;
      this.normalizedDynamicDeclPathsSource = importKeys;
    }
    return this.normalizedDynamicDeclPaths;
  }

  private isDynamicDeclFile(fileName: string): boolean {
    const importKeys = this.getDynamicDeclImportKeys();
    const resolved = path.resolve(fileName);
    if (importKeys.has(resolved)) {
      return true;
    }
    return this.getNormalizedDynamicDeclPaths().has(this.normalizePathForComparison(resolved));
  }

  // Whether the native side supports refreshing an external program's cached content
  // ('refreshExternalProgram' capability); older libraries keep the previous behavior. The
  // native loader overrides the declared fallbacks with Object.assign, so a still-inherited
  // prototype method means the native module never registered the function.
  public hasExternalProgramRefreshSupport(): boolean {
    const refresh = global.es2pandaPublic._RefreshExternalProgram;
    return refresh !== undefined && refresh !== Es2pandaNativeModule.prototype._RefreshExternalProgram;
  }

  // A dynamic declaration file is the interop contract the consumer files resolve through: its
  // text is cached on the native side under every import key that resolves to it and its parsed
  // program lives in the consumer contexts' externals, while its exports stay in the global
  // symbol reference index. A change must refresh all three, otherwise the consumers keep
  // checking, completing and auto-importing against the stale declaration.
  private refreshDynamicDecl(declPath: string, newContent: string, reregisterExports: boolean = true): void {
    const importKeys = this.getDynamicDeclImportKeys().get(path.resolve(declPath)) ?? new Set<string>();
    this.indexedDynamicDecls.delete(declPath);

    // The edit path only updates the native static content cache: it passes the canonical
    // null context, so no program is dropped from the active context on the keystroke
    // path. The context-side work (program drop, re-parse into the global program table,
    // export re-registration, consumer recompile) is a strictly ordered sequence on the
    // native side - the program-table entry a context still references must be repopulated
    // before that context is reused - and runs as one batch in flushPendingDeclIndex.
    // The delete path stays synchronous: it must invalidate the consumers immediately.
    const activeEntry = this.filesMap.size === 1 ? Array.from(this.filesMap.entries())[0] : undefined;
    const contextPtr = reregisterExports
      ? nullptr
      : activeEntry
        ? activeEntry[1].fileContext
        : nullptr;
    if (this.hasExternalProgramRefreshSupport()) {
      // The declaration may be keyed by its virtual dependency keys ('dynlib/Utils', the bare
      // package name) and by its absolute path (direct introductions); refresh every form.
      importKeys.forEach((importKey) => {
        global.es2pandaPublic._RefreshExternalProgram(contextPtr, importKey, declPath, newContent);
      });
      global.es2pandaPublic._RefreshExternalProgram(contextPtr, declPath, declPath, newContent);
    }
    if (reregisterExports) {
      // Re-register the declaration exports through a temporary context: the consumer
      // recompile only re-introduces the declaration when the active file imports the
      // module - the editor may well sit on a file that does not, and the missing
      // contributions would leave the index without the declaration exports (auto import
      // serves nothing at all then).
      this.scheduleDeclIndex(declPath, newContent);
      return;
    }
    // A removed declaration skips the re-registration and stays without exports: the empty
    // content is no usable source and the disk fallback would undo the refresh. The stale
    // contributions are removed only after the consumer recompile below: the native index
    // walks of that recompile expect a consistent registration state.
    if (activeEntry === undefined) {
      this.tryRemoveSymbolReferenceIndex(declPath);
      return;
    }
    // Force-recompile the active consumer so its imports re-resolve against the refreshed
    // content: diagnostics, the checker and the symbol index rebuild from the new declaration.
    this.prepareFileCache(activeEntry[0], { newDoc: activeEntry[1].fileContent }, false, true);
    this.tryRemoveSymbolReferenceIndex(declPath);
  }

  // Stages one declaration for the debounced export-index rebuild: the latest editor content
  // wins, a single shared timer serves the whole burst. The immediate text-cache refresh above
  // is visible to every later first introduction; the context-side program refresh, the
  // export re-registration and the consumer recompile land together in the flush, keeping the
  // native invariants (program table repopulated before context reuse) intact.
  private scheduleDeclIndex(declPath: string, content: string): void {
    if (this.disposed) {
      return;
    }
    this.pendingDeclIndexByPath.set(declPath, content);
    if (this.pendingDeclIndexTimer !== undefined) {
      return;
    }
    this.pendingDeclIndexTimer = setTimeout(() => this.flushPendingDeclIndex(), Lsp.declIndexDebounceMs);
  }

  // Runs the staged declaration refresh in the one order the native side accepts: drop the
  // parsed programs of the active context, re-parse the fresh content into the global
  // program table (a temporary checked context), re-register the exports, and only then
  // force-recompile the active consumer - a context must never observe its import's program
  // table entry between the drop and the re-parse. The map is taken out first so edits
  // arriving while the flush runs stage a fresh round instead of interleaving.
  private flushPendingDeclIndex(): void {
    if (this.pendingDeclIndexTimer !== undefined) {
      clearTimeout(this.pendingDeclIndexTimer);
      this.pendingDeclIndexTimer = undefined;
    }
    const pending = this.pendingDeclIndexByPath;
    this.pendingDeclIndexByPath = new Map();
    if (this.disposed || pending.size === 0) {
      return;
    }
    const activeEntry = this.filesMap.size === 1 ? Array.from(this.filesMap.entries())[0] : undefined;
    const contextPtr = activeEntry ? activeEntry[1].fileContext : nullptr;
    pending.forEach((content, declPath) => {
      const importKeys = this.getDynamicDeclImportKeys().get(path.resolve(declPath)) ?? new Set<string>();
      this.tryRemoveSymbolReferenceIndex(declPath);
      if (this.hasExternalProgramRefreshSupport()) {
        importKeys.forEach((importKey) => {
          global.es2pandaPublic._RefreshExternalProgram(contextPtr, importKey, declPath, content);
        });
        global.es2pandaPublic._RefreshExternalProgram(contextPtr, declPath, declPath, content);
      }
      this.indexDynamicDeclFile(declPath, content);
    });
    if (activeEntry !== undefined) {
      // Force-recompile the active consumer so its imports re-resolve against the refreshed
      // programs: diagnostics, the checker and the symbol index observe the new content.
      this.prepareFileCache(activeEntry[0], { newDoc: activeEntry[1].fileContent }, false, true);
    }
  }

  private cancelPendingDeclIndex(declPath?: string): void {
    if (declPath === undefined) {
      if (this.pendingDeclIndexTimer !== undefined) {
        clearTimeout(this.pendingDeclIndexTimer);
        this.pendingDeclIndexTimer = undefined;
      }
      this.pendingDeclIndexByPath.clear();
      return;
    }
    this.pendingDeclIndexByPath.delete(declPath);
  }

  // Dynamic imports are foreign bindings: their interop declaration files are not parsed
  // into the context externals, so the symbol reference index never sees them. Index the
  // declaration files of the dynamic modules imported by the given file explicitly, so
  // reference queries also report references inside the dynamic SDK declarations.
  private indexDynamicSdkDecls(fileName: String): void {
    const moduleInfo = this.moduleInfos[path.resolve(fileName.valueOf())];
    const arktsConfigFile = moduleInfo?.arktsConfigFile;
    if (!arktsConfigFile || !fs.existsSync(arktsConfigFile)) {
      return;
    }
    const dynamicImports = this.getDynamicImports(fileName.valueOf(), this.getFileSource(fileName.valueOf()));
    if (dynamicImports.length === 0) {
      return;
    }
    const dependencies = this.getDynamicDeclDependencies(arktsConfigFile);
    if (dependencies === undefined) {
      return;
    }
    dynamicImports.forEach((moduleName) => {
      const declPath = dependencies[moduleName]?.path;
      if (
        !declPath ||
        !fs.existsSync(declPath) ||
        this.indexedDynamicDecls.has(declPath) ||
        // A staged re-index is in flight for this declaration: an immediate rebuild here
        // would duplicate the very cost the debounce avoids and register the stale disk
        // content the pending editor text replaces.
        this.pendingDeclIndexByPath.has(declPath)
      ) {
        return;
      }
      this.indexDynamicDeclFile(declPath);
    });
  }

  // Auto import entries come from the symbol export index, which only holds programs that
  // were parsed somewhere. The files a project's dynamic module lists in its decl-fileInfo
  // are not parsed unless some file imports them, so their exported symbols (a sibling
  // file nobody imports yet) would never be suggested. Index every listed declaration up
  // front so the import suggestions cover the whole module. Runs before the cache
  // context's own external indexing so the live context's registrations replace these
  // for the files it also parses.
  private indexProjectDynamicDecls(): void {
    Object.values(this.buildConfigs).forEach((buildConfig) => this.indexModuleDeclFiles(buildConfig));
  }

  private indexModuleDeclFiles(buildConfig: BuildConfig): void {
    if (!buildConfig.declFilesPath || !fs.existsSync(buildConfig.declFilesPath)) {
      return;
    }
    let declFiles: Record<string, { declPath?: string }>;
    try {
      declFiles = (JSON5.parse(fs.readFileSync(buildConfig.declFilesPath, 'utf-8'))?.files ?? {}) as Record<
        string,
        { declPath?: string }
      >;
    } catch (error) {
      logger.warn(`failed to index decl files of module ${buildConfig.packageName}: ${String(error)}`);
      return;
    }
    Object.values(declFiles).forEach((entry) => this.indexDeclFileIfNeeded(entry?.declPath));
  }

  private indexDeclFileIfNeeded(declPath?: string): void {
    if (
      declPath &&
      fs.existsSync(declPath) &&
      !this.indexedDynamicDecls.has(declPath) &&
      // See indexDynamicSdkDecls: a staged re-index owns the registration of this file.
      !this.pendingDeclIndexByPath.has(declPath)
    ) {
      this.indexDynamicDeclFile(declPath);
    }
  }

  private collectPreparedReferences(
    filename: String,
    ptr: KPointer,
    activeContext?: KNativePointer
  ): LspReferenceData[] {
    const refs = new LspReferences(ptr);
    const collected: LspReferenceData[] = [];
    const tempDeclContexts = new Map<string, [Config, KNativePointer] | null>();
    try {
      refs.referenceInfos.forEach((ref) => {
        this.prepareReferenceResult(filename, ref, activeContext, tempDeclContexts);
        collected.push(ref);
      });
    } finally {
      this.destroyTempDeclContexts(tempDeclContexts);
    }
    return Array.from(new Set(collected));
  }

  private getReferencesFromFileCache(filename: String, offset: number): LspReferenceData[] | undefined {
    return this.withFileCacheForQuery(filename, (fileCache) => {
      const codePointOffset = TextPositionUtils.utf16OffsetToCodePointOffset(fileCache.fileContent, offset);
      if (codePointOffset === undefined) {
        return undefined;
      }
      const cachedPtr = global.es2panda._getReferencesAtPositionFromIndex(fileCache.fileContext, codePointOffset);
      return this.collectPreparedReferences(filename, cachedPtr, fileCache.fileContext);
    });
  }

  getReferencesAtPosition(filename: String, offset: number, nodeInfos?: NodeInfo[]): LspReferenceData[] | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getReferencesAtPosition', this.perfMetricLogFilePath) : undefined;
    let result: LspDefinitionData[] = [];
    if (nodeInfos) {
      const anchor = this.getAtPositionByNodeInfos(filename, nodeInfos, 'reference') as LspReferenceData | undefined;
      result = anchor ? [anchor] : [];
      result.forEach((ref) => {
        this.convertTextSpanToUtf16(this.getFileSource(ref.fileName.valueOf()), ref);
      });
      perfScope?.end();
      return result;
    }

    const isWindows = typeof process !== 'undefined' && process.platform === 'win32';
    filename = isWindows ? filename.replace(/\//g, '\\') : filename;
    // Index the dynamic SDK declaration files imported by this file before querying.
    this.indexDynamicSdkDecls(filename);
    if ((this.filesMap?.size ?? 0) > 0) {
      const cachedResult = this.getReferencesFromFileCache(filename, offset);
      perfScope?.end();
      return cachedResult;
    }

    const source = this.getFileSource(filename.valueOf());
    const codePointOffset = TextPositionUtils.utf16OffsetToCodePointOffset(source, offset);
    if (codePointOffset === undefined) {
      perfScope?.end();
      return undefined;
    }
    const [cfg, ctx] = this.createContextForCrossModule(filename) ?? [];
    if (!cfg || !ctx) {
      perfScope?.end();
      return;
    }
    let ptr: KPointer;
    try {
      global.es2panda._buildSymbolReferenceIndexForContextWithExternal(ctx);
      ptr = global.es2panda._getReferencesAtPositionFromIndex(ctx, codePointOffset);
    } finally {
      this.destroyContext(cfg, ctx);
    }

    result = this.collectPreparedReferences(filename, ptr);
    perfScope?.end();
    return result;
  }

  private addDynamicDeclFilePaths(declFilesJson: string, compileFiles: string[]): void {
    try {
      const data = fs.readFileSync(declFilesJson, 'utf-8');
      const declFilesObj = JSON.parse(data);
      if (declFilesObj && declFilesObj.files) {
        Object.keys(declFilesObj.files).forEach((fileName) => {
          const fileItem = declFilesObj.files[fileName];
          if (fileItem && fileItem.declPath && compileFiles.indexOf(fileItem) < 0) {
            compileFiles.push(fileItem.declPath);
          }
        });
      }
    } catch (error) {
      console.error('Failed to parse declFilesJson:', error);
    }
  }

  private isDeclNodeInfoPathUnderDirectory(directory: string | undefined, fileName: string): boolean {
    if (!directory) {
      return false;
    }
    if (this.isPathUnderDirectory(directory, fileName)) {
      return true;
    }
    if (matchDeclSuffix(fileName) === undefined) {
      return false;
    }
    try {
      return this.isPathUnderDirectory(fs.realpathSync(directory), fs.realpathSync(fileName));
    } catch {
      return false;
    }
  }

  private isDeclNodeInfoTarget(paramFileName: String, fileName: String): boolean {
    const targetPath = fileName.valueOf();
    if (!targetPath) {
      return false;
    }
    if (this.isDynamicDeclFile(targetPath)) {
      return true;
    }
    // The module's interopApiPath can point to the dynamic SDK even for static Kit imports.
    const staticRoot = this.pathConfig.buildSdkPath;
    if (staticRoot && matchDeclSuffix(fileName.valueOf()) !== undefined &&
        this.isPathUnderDirectory(path.join(staticRoot, 'build-tools', 'interop', 'declaration'), fileName.valueOf())) {
      return true;
    }
    const moduleInfo = this.getModuleInfo(paramFileName.valueOf());
    const buildConfigs = moduleInfo
      ? this.buildConfigs?.[moduleInfo.packageName]
        ? [this.buildConfigs[moduleInfo.packageName]]
        : []
      : Object.values(this.buildConfigs ?? {});
    return buildConfigs.some((buildConfig) => {
      const matchesDeclgenOutDir =
        matchDeclSuffix(targetPath) !== undefined &&
        this.isDeclNodeInfoPathUnderDirectory(buildConfig?.declgenOutDir, targetPath);
      return matchesDeclgenOutDir || this.isDeclNodeInfoPathUnderDirectory(buildConfig?.interopApiPath, targetPath);
    });
  }

  private queryNodeInfosFromContext(
    contextPtr: KNativePointer,
    fileName: String,
    start: number,
    errorMsg: string
  ): LspNodeInfo[] | undefined {
    try {
      const ptr = global.es2panda._getNodeInfosByDefinitionData(contextPtr, fileName, start);
      const nodeInfos = new NativePtrDecoder().decode(ptr).map((elPeer: KNativePointer) => {
        return new LspNodeInfo(elPeer);
      });
      if (nodeInfos.length && !this.getSdkNodeSource(fileName.valueOf(), true)) {
        this.rememberNodeInfoSymbolId(nodeInfos, contextPtr, fileName, start);
      }
      return nodeInfos;
    } catch (error) {
      logger.error(errorMsg, error);
      return undefined;
    }
  }

  private destroyTempDeclContexts(tempDeclContexts: Map<string, [Config, KNativePointer] | null>): void {
    tempDeclContexts.forEach((entry) => {
      if (entry) {
        this.destroyContext(entry[0], entry[1]);
      }
    });
    tempDeclContexts.clear();
  }

  private getNodeInfosFromTempContext(
    fileName: String,
    start: number,
    tempDeclContexts?: Map<string, [Config, KNativePointer] | null>
  ): LspNodeInfo[] | undefined {
    const normalizedFileName = this.normalizeDriveLetter(fileName.valueOf());
    const created = this.createContext(fileName, true, undefined, true);
    if (!created) {
      tempDeclContexts?.set(normalizedFileName, null);
      return undefined;
    }
    const [declFileCfg, declFileCtx] = created;
    if (tempDeclContexts) {
      tempDeclContexts.set(normalizedFileName, created);
      return this.queryNodeInfosFromContext(declFileCtx, fileName, start, 'failed to getNodeInfos');
    }
    try {
      return this.queryNodeInfosFromContext(declFileCtx, fileName, start, 'failed to getNodeInfos');
    } finally {
      this.destroyContext(declFileCfg, declFileCtx);
    }
  }

  private resolveDeclNodeInfos(
    fileName: String,
    start: number,
    activeContext?: KNativePointer,
    tempDeclContexts?: Map<string, [Config, KNativePointer] | null>
  ): LspNodeInfo[] | undefined {
    const normalizedFileName = this.normalizeDriveLetter(fileName.valueOf());
    if (tempDeclContexts?.has(normalizedFileName)) {
      const cachedTemp = tempDeclContexts.get(normalizedFileName);
      return cachedTemp
        ? this.queryNodeInfosFromContext(cachedTemp[1], fileName, start, 'failed to getNodeInfos')
        : undefined;
    }
    const ownFileContext = this.filesMap?.get(normalizedFileName)?.fileContext;
    const contextPtr = activeContext ?? ownFileContext;
    if (contextPtr === undefined) {
      return this.getNodeInfosFromTempContext(fileName, start, tempDeclContexts);
    }
    const nodeInfos = this.queryNodeInfosFromContext(contextPtr, fileName, start, 'failed to getNodeInfos by fileCache');
    const canFallbackToTemp =
      tempDeclContexts !== undefined && activeContext !== undefined && ownFileContext === undefined;
    if (nodeInfos !== undefined && nodeInfos.length === 0 && canFallbackToTemp) {
      return this.getNodeInfosFromTempContext(fileName, start, tempDeclContexts);
    }
    return nodeInfos;
  }

  private getNodeInfos(
    paramFileName: String,
    fileName: String,
    position: number,
    activeContext?: KNativePointer,
    tempDeclContexts?: Map<string, [Config, KNativePointer] | null>
  ): LspNodeInfo[] | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getNodeInfos', this.perfMetricLogFilePath) : undefined;
    if (!this.isDeclNodeInfoTarget(paramFileName, fileName)) {
      perfScope?.end();
      return [];
    }
    const nodeInfos = this.resolveDeclNodeInfos(fileName, position, activeContext, tempDeclContexts);
    perfScope?.end();
    return nodeInfos;
  }

  private forEachMatchableNode(nodeInfos: NodeInfo[], visit: (info: NodeInfo, kind: AstNodeType) => void): void {
    nodeInfos.forEach((nodeInfo) => {
      const kind = NODE_INFO_KIND_CONVERSIONS.get(nodeInfo.kind) ?? nodeInfo.kind;
      if (UNMATCHABLE_NODE_KINDS.has(kind)) {
        logger.error(`unmatchable node info kind ${AstNodeType[kind]} for name ${nodeInfo.name}`);
        return;
      }
      visit(nodeInfo, kind);
    });
  }

  private createNodeInfoPtrs(nodeInfos: NodeInfo[]): KPointer[] {
    const nodeInfoPtrs: KPointer[] = [];
    this.forEachMatchableNode(nodeInfos, (info, kind) => {
      nodeInfoPtrs.push(global.es2panda._CreateNodeInfoPtr(info.name, kind, info.paramNumber ?? -1));
    });
    return nodeInfoPtrs;
  }

  private getSdkNodeSource(declFilePath: string, allowOriginal: boolean): string | undefined {
    const file = path.normalize(declFilePath.replace(/\\/g, '/'));
    const staticRoot = this.pathConfig.buildSdkPath;
    if (allowOriginal && staticRoot && matchDeclSuffix(file) !== undefined &&
        /^api[\\/]/.test(path.relative(staticRoot, file))) {
      return this.normalizeDriveLetter(path.resolve(file));
    }
    const interopRoot = this.defaultBuildConfig.interopApiPath;
    if (interopRoot) {
      const relative = path.relative(interopRoot, file);
      if (!path.isAbsolute(relative) && /^(api|kits|arkts|component)[\\/]/.test(relative)) {
        const source = path.resolve(staticRoot, relative);
        if (fs.existsSync(source)) {
          return this.normalizeDriveLetter(source);
        }
      }
    }
    const unified = file.replace(/\\/g, '/');
    const segment = '/build-tools/interop/declaration/';
    return unified.includes(segment)
      ? this.normalizeDriveLetter(path.normalize(unified.replace(segment, '/')))
      : undefined;
  }

  private resolveNativeSdkLookupFlags(sdkLookup: boolean): [boolean, boolean] {
    const useIndex = sdkLookup && typeof global.es2panda._getIndexedNodeDefinition === 'function' &&
      global.es2panda._getIndexedNodeDefinition !== Es2pandaNativeModule.prototype._getIndexedNodeDefinition;
    const useBinder = sdkLookup && typeof global.es2panda._getBoundNodeDefinition === 'function' &&
      global.es2panda._getBoundNodeDefinition !== Es2pandaNativeModule.prototype._getBoundNodeDefinition;
    return [useIndex, useBinder];
  }

  private buildNodeInfoQuery(
    nodeInfos: NodeInfo[], file: string, useNativeLookup: boolean
  ): { source: string; chain: Uint8Array } | undefined {
    if (!useNativeLookup) {
      return undefined;
    }
    const fields: string[] = [];
    this.forEachMatchableNode(nodeInfos, (info, kind) => {
      fields.push(info.name.valueOf(), String(kind), String(info.paramNumber ?? -1));
    });
    return { source: this.getFileSource(file), chain: passStringArray(fields) };
  }

  private wrapNativeNodeDefinition(
    ptr: KPointer, type: 'definition' | 'reference' | 'renameLocation', file: string
  ): LspDefinitionData | LspReferenceData {
    return type === 'definition' ? new LspDefinitionData(ptr, file) : new LspReferenceData(ptr, file);
  }

  private tryGetIndexedNodeDefinition(
    query: { source: string; chain: Uint8Array }, file: string, fileCache: mainFileCache | undefined,
    useIndex: boolean, useBinder: boolean, type: 'definition' | 'reference' | 'renameLocation'
  ): LspDefinitionData | LspReferenceData | undefined {
    if (!useIndex || (fileCache !== undefined && useBinder)) {
      return undefined;
    }
    const indexed = global.es2panda._getIndexedNodeDefinition(file, query.source, query.chain);
    return indexed !== nullptr ? this.wrapNativeNodeDefinition(indexed, type, file) : undefined;
  }

  private tryGetActiveProjectNodeDefinition(
    query: { source: string; chain: Uint8Array }, file: string, fileCache: mainFileCache | undefined,
    useBinder: boolean, type: 'definition' | 'reference' | 'renameLocation'
  ): LspDefinitionData | LspReferenceData | undefined {
    if (!useBinder || fileCache !== undefined || this.filesMap.size !== 1 ||
        this.pendingDeclIndexByPath.size !== 0 || this.pendingInvalidationRoots.size !== 0) {
      return undefined;
    }
    // Borrow the active project only while its external declaration table is stable.
    const [active] = Array.from(this.filesMap.values());
    const bound = global.es2panda._getBoundNodeDefinition(active.fileContext, file, query.source, query.chain);
    return bound !== nullptr ? this.wrapNativeNodeDefinition(bound, type, file) : undefined;
  }

  private tryGetBoundNodeDefinition(
    ctx: KPointer, query: { source: string; chain: Uint8Array } | undefined, file: string, useBinder: boolean,
    type: 'definition' | 'reference' | 'renameLocation'
  ): LspDefinitionData | LspReferenceData | undefined {
    if (!useBinder || query === undefined) {
      return undefined;
    }
    const bound = global.es2panda._getBoundNodeDefinition(ctx, file, query.source, query.chain);
    return bound !== nullptr ? this.wrapNativeNodeDefinition(bound, type, file) : undefined;
  }

  private queryNodeInfoPosition(
    ctx: KPointer, nodeInfos: NodeInfo[], type: 'definition' | 'reference' | 'renameLocation'
  ): KPointer {
    const nodes = this.createNodeInfoPtrs(nodeInfos);
    return type === 'renameLocation'
      ? global.es2panda._findRenameLocationsFromNode(ctx, passPointerArray(nodes), nodes.length)
      : global.es2panda._getDefinitionDataFromNode(ctx, passPointerArray(nodes), nodes.length);
  }

  private wrapQueriedNodeInfo(
    ptr: KPointer, type: 'definition' | 'reference' | 'renameLocation', sourceFilePath: string
  ): LspNode {
    if (type === 'renameLocation') {
      return new LspRenameLocation(ptr, sourceFilePath);
    }
    return type === 'definition' ? new LspDefinitionData(ptr, sourceFilePath) :
      new LspReferenceData(ptr, sourceFilePath);
  }

  // A lone ETSGLOBAL class chain denotes the synthetic global class, which has no source
  // span. This covers BOTH the module-string callback (`import ... from 'static@xxx'`,
  // emitted via MODULE_DEFINITION_POSITION) and any ordinary definition query whose
  // upward node walk yields only the global class (a top-level token with no other
  // symbol-kind ancestor). In every such case the answer is the file itself at (0, 0),
  // matching the file-level result; the regular matching/index path would also resolve
  // the span-less global class to an empty/zero result, so short-circuiting is equivalent.
  // No context, index, or memo lookup is needed. References/rename keep existing behavior.
  private tryGetModuleAnchorDefinition(
    declFilePath: String,
    nodeInfos: NodeInfo[],
    type: 'definition' | 'reference' | 'renameLocation'
  ): LspDefinitionData | undefined {
    if (type !== 'definition' || nodeInfos.length !== 1 ||
        nodeInfos[0].name !== 'ETSGLOBAL' || nodeInfos[0].kind !== AstNodeType.CLASS_DECLARATION) {
      return undefined;
    }
    // The callback may carry the interop declaration path (GetImportFilePath returns
    // DeclPath() for a specified-decl import), so resolve it with the same mapping the
    // regular path uses: project declaration source, then the SDK source. The mapping
    // is text-only for the interop segment form, so keep the given path when the mapped
    // file is absent: the anchor must stay readable for the caller's offset conversion.
    const givenPath = declFilePath.valueOf();
    const mapped = this.declFileMap[givenPath] ?? this.getSdkNodeSource(givenPath, true);
    const mappedPath = mapped?.valueOf();
    const anchorPath = mappedPath !== undefined && fs.existsSync(mappedPath) ? mappedPath : givenPath;
    return LspDefinitionData.fileAnchor(anchorPath);
  }

  private queryNodeInfoInContext(
    ctx: KPointer, nodeInfos: NodeInfo[], query: { source: string; chain: Uint8Array } | undefined,
    file: string, useBinder: boolean, type: 'definition' | 'reference' | 'renameLocation',
    sourceFilePath: string, errorLabel: string
  ): LspNode | undefined {
    try {
      const bound = this.tryGetBoundNodeDefinition(ctx, query, file, useBinder, type);
      if (bound !== undefined) {
        return bound;
      }
      return this.wrapQueriedNodeInfo(this.queryNodeInfoPosition(ctx, nodeInfos, type), type, sourceFilePath);
    } catch (error) {
      logger.error(errorLabel, error);
      return undefined;
    }
  }

  private getAtPositionByNodeInfos(
    declFilePath: String,
    nodeInfos: NodeInfo[],
    type: 'definition' | 'reference' | 'renameLocation'
  ): LspNode | undefined {
    const anchor = this.tryGetModuleAnchorDefinition(declFilePath, nodeInfos, type);
    if (anchor !== undefined) {
      return anchor;
    }
    const projectSource = this.declFileMap[declFilePath.valueOf()];
    const sourceFilePath = projectSource ?? this.getSdkNodeSource(declFilePath.valueOf(), type !== 'renameLocation');
    if (sourceFilePath === undefined) {
      return this.getAtPositionByNodeInfosFromIndex(declFilePath, nodeInfos, type);
    }
    const file = sourceFilePath.valueOf();
    const fileCache = this.filesMap.get(this.normalizeDriveLetter(file));
    const sdkLookup = projectSource === undefined && type !== 'renameLocation';
    const [useIndex, useBinder] = this.resolveNativeSdkLookupFlags(sdkLookup);
    const query = this.buildNodeInfoQuery(nodeInfos, file, useIndex || useBinder);
    if (query !== undefined) {
      const indexed = this.tryGetIndexedNodeDefinition(query, file, fileCache, useIndex, useBinder, type);
      if (indexed !== undefined) {
        return indexed;
      }
      const active = this.tryGetActiveProjectNodeDefinition(query, file, fileCache, useBinder, type);
      if (active !== undefined) {
        return active;
      }
    }
    if (projectSource !== undefined && (this.filesMap?.size ?? 0) > 0 && fs.existsSync(file)) {
      return this.withFileCacheForQuery(file, (cached) => {
        return this.queryNodeInfoInContext(cached.fileContext, nodeInfos, query, file, useBinder, type, sourceFilePath,
          'failed to getAtPositionByNodeInfos by fileCache');
      });
    }
    const temporary = fileCache ? undefined : this.createContext(file, true, query?.source);
    const ctx = fileCache?.fileContext ?? temporary?.[1];
    if (!ctx) { return; }
    try {
      return this.queryNodeInfoInContext(ctx, nodeInfos, query, file, useBinder, type, sourceFilePath,
        'failed to getAtPositionByNodeInfos');
    } finally {
      if (temporary) { this.destroyContext(temporary[0], temporary[1]); }
    }
  }

  getTypeHierarchies(filename: String, offset: number): LspTypeHierarchiesInfo | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getTypeHierarchies', this.perfMetricLogFilePath) : undefined;
    let ptr: KPointer;
    let ctxFile: KPointer;
    let mainCfg: Config | undefined;
    let mainCtx: KPointer | undefined;

    try {
      let fileCache = this.filesMap.get(this.normalizeDriveLetter(filename.valueOf()));
      if (fileCache) {
        try {
          ctxFile = fileCache.fileContext;
          ptr = global.es2panda._getTypeHierarchies(ctxFile, ctxFile, offset);
        } catch (error) {
          logger.error('failed to getTypeHierarchies by fileCache', error);
          return;
        }
      } else {
        const [cfg, ctx] = this.createContextForCrossModule(filename) ?? [];
        if (!cfg || !ctx) { return; }
        mainCfg = cfg;
        mainCtx = ctx;
        ctxFile = ctx;
        try {
          ptr = global.es2panda._getTypeHierarchies(ctxFile, ctxFile, offset);
        } catch (error) {
          logger.error('failed to getTypeHierarchies', error);
          return;
        }
      }

      let ref = new LspTypeHierarchiesInfo(ptr);
      if (ref.fileName === '') {
        return;
      }
      let result: LspTypeHierarchiesInfo[] = [];
      let compileFiles = this.getMergedCompileFilesCrossModule(filename);
      for (let i = 0; i < compileFiles.length; i++) {
        let searchPtr: KPointer;
        let searchFileCache = this.filesMap.get(this.normalizeDriveLetter(compileFiles[i].valueOf()));
        if (searchFileCache) {
          try {
            searchPtr = global.es2panda._getTypeHierarchies(searchFileCache.fileContext, ctxFile, offset);
          } catch (error) {
            logger.error('failed to getTypeHierarchies by fileCache', error);
            return;
          }
        } else {
          const [cfg, searchCtx] = this.createContextForCrossModule(compileFiles[i]) ?? [];
          if (!cfg || !searchCtx) { return; }
          try {
            searchPtr = global.es2panda._getTypeHierarchies(searchCtx, ctxFile, offset);
          } catch (error) {
            logger.error('failed to getTypeHierarchies', error);
            return;
          } finally {
            this.destroyContext(cfg, searchCtx);
          }
        }
        let refs = new LspTypeHierarchiesInfo(searchPtr);
        if (i > 0) {
          result[0].subHierarchies.subOrSuper = result[0].subHierarchies.subOrSuper.concat(
            refs.subHierarchies.subOrSuper
          );
        } else {
          result.push(refs);
        }
      }
      for (let j = 0; j < result[0].subHierarchies.subOrSuper.length; j++) {
        let res = this.getTypeHierarchies(
          result[0].subHierarchies.subOrSuper[j].fileName,
          result[0].subHierarchies.subOrSuper[j].pos
        );
        if (res) {
          let subOrSuperTmp = result[0].subHierarchies.subOrSuper[j].subOrSuper.concat(res.subHierarchies.subOrSuper);
          result[0].subHierarchies.subOrSuper[j].subOrSuper = Array.from(
            new Map(
              subOrSuperTmp.map((item) => [`${item.fileName}-${item.type}-${item.pos}-${item.name}`, item])
            ).values()
          );
        }
      }
      perfScope?.end();
      return result[0];
    } finally {
      if (mainCfg && mainCtx) {
        this.destroyContext(mainCfg, mainCtx);
      }
    }
  }

  getClassHierarchyInfo(filename: String, offset: number): LspClassHierarchy | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getClassHierarchyInfo', this.perfMetricLogFilePath) : undefined;
    let ptr: KPointer;
    let fileCache = this.filesMap.get(this.normalizeDriveLetter(filename.valueOf()));
    if (fileCache) {
      try {
        ptr = global.es2panda._getClassHierarchyInfo(fileCache.fileContext, offset);
      } catch (error) {
        logger.error('failed to getClassHierarchyInfo by fileCache', error);
        return;
      }
    } else {
      const [cfg, ctx] = this.createContextForCrossModule(filename) ?? [];
      if (!cfg || !ctx) { return; }
      try {
        ptr = global.es2panda._getClassHierarchyInfo(ctx, offset);
      } catch (error) {
        logger.error('failed to getClassHierarchyInfo', error);
        return;
      } finally {
        this.destroyContext(cfg, ctx);
      }
    }
    const result = new LspClassHierarchy(ptr);
    perfScope?.end();
    return result;
  }

  getAliasScriptElementKind(filename: String, offset: number): LspCompletionEntryKind | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getAliasScriptElementKind', this.perfMetricLogFilePath) : undefined;
    const result = this.withFileCacheForQuery(filename, (fileCache) => {
      try {
        return global.es2panda._getAliasScriptElementKind(fileCache.fileContext, offset);
      } catch (error) {
        logger.error('failed to getAliasScriptElementKind by fileCache', error);
        return undefined;
      }
    });
    perfScope?.end();
    return result;
  }

  getClassHierarchies(filename: String, offset: number): LspClassHierarchies | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getClassHierarchies', this.perfMetricLogFilePath) : undefined;
    let contextList = [];
    let nativeContextList: KPointer;
    let fileCache = this.filesMap.get(this.normalizeDriveLetter(filename.valueOf()));
    if (fileCache) {
      nativeContextList = global.es2panda._pushBackToNativeContextVector(fileCache.fileContext, fileCache.fileContext, 1)
    } else {
      const [cfg, ctx] = this.createContextForCrossModule(filename) ?? [];
      if (!cfg || !ctx) { return; }
      contextList.push({ ctx: ctx, cfg: cfg });
      nativeContextList = global.es2panda._pushBackToNativeContextVector(ctx, ctx, 1);
    }
    let compileFiles = this.getMergedCompileFilesCrossModule(filename);
    for (let i = 0; i < compileFiles.length; i++) {
      let filePath = path.resolve(compileFiles[i]);
      if (path.resolve(filename.valueOf()) === filePath) {
        continue;
      }

      let searchFileCache = this.filesMap.get(this.normalizeDriveLetter(filePath));
      if (searchFileCache) {
        global.es2panda._pushBackToNativeContextVector(searchFileCache.fileContext, nativeContextList, 0);
      } else {
        const [searchCfg, searchCtx] = this.createContextForCrossModule(filePath) ?? [];
        if (!searchCfg || !searchCtx) { return; }
        contextList.push({ ctx: searchCtx, cfg: searchCfg });
        global.es2panda._pushBackToNativeContextVector(searchCtx, nativeContextList, 0);
      }
    }
    let ptr = global.es2panda._getClassHierarchies(nativeContextList, filename, offset);
    PluginDriver.getInstance().runPluginHook(PluginHook.CLEAN);
    for (const { ctx, cfg } of contextList) {
      this.destroyContext(cfg, ctx);
    }
    const result = new LspClassHierarchies(ptr);
    perfScope?.end();
    return result;
  }

  getClassPropertyInfo(
    filename: String,
    offset: number,
    shouldCollectInherited: boolean = false
  ): LspClassPropertyInfo | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getClassPropertyInfo', this.perfMetricLogFilePath) : undefined;
    let ptr: KPointer;
    let fileCache = this.filesMap.get(this.normalizeDriveLetter(filename.valueOf()));
    if (fileCache) {
      try {
        ptr = global.es2panda._getClassPropertyInfo(fileCache.fileContext, offset, shouldCollectInherited);
      } catch (error) {
        logger.error('failed to getClassPropertyInfo by fileCache', error);
        return;
      }
    } else {
      const [cfg, ctx] = this.createContextForCrossModule(filename) ?? [];
      if (!cfg || !ctx) { return; }
      try {
        ptr = global.es2panda._getClassPropertyInfo(ctx, offset, shouldCollectInherited);
      } catch (error) {
        logger.error('failed to getClassPropertyInfo', error);
        return;
      } finally {
        this.destroyContext(cfg, ctx);
      }
    }
    const result = new LspClassPropertyInfo(ptr);
    perfScope?.end();
    return result;
  }

  getOrganizeImports(filename: String): LspFileTextChanges | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getOrganizeImports', this.perfMetricLogFilePath) : undefined;
    const result = this.withFileCacheForQuery(filename, (fileCache) => {
      try {
        const ptr = global.es2panda._organizeImports(fileCache.fileContext, filename);
        PluginDriver.getInstance().runPluginHook(PluginHook.CLEAN);
        return new LspFileTextChanges(ptr);
      } catch (error) {
        logger.error('failed to getOrganizeImports by fileCache', error);
        return undefined;
      }
    });
    perfScope?.end();
    return result;
  }

  findSafeDeleteLocation(filename: String, offset: number): LspSafeDeleteLocationInfo[] | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('findSafeDeleteLocation', this.perfMetricLogFilePath) : undefined;
    let ptr: KPointer;
    const fileCache = this.filesMap.get(this.normalizeDriveLetter(filename.valueOf()));
    if (fileCache) {
      try {
        ptr = global.es2panda._findSafeDeleteLocation(fileCache.fileContext, offset);
      } catch (error) {
        logger.error('failed to findSafeDeleteLocation by fileCache', error);
        return;
      }
    } else {
      const [cfg, ctx] = this.createContextForCrossModule(filename) ?? [];
      if (!cfg || !ctx) {
        return;
      }
      try {
        global.es2panda._buildSymbolReferenceIndexForContextWithExternal(ctx);
        ptr = global.es2panda._findSafeDeleteLocation(ctx, offset);
      } catch (error) {
        logger.error('failed to findSafeDeleteLocation', error);
        return;
      } finally {
        this.destroyContext(cfg, ctx);
      }
    }
    let refs = new LspSafeDeleteLocation(ptr);
    let result: LspSafeDeleteLocationInfo[] = refs.safeDeleteLocationInfos;
    const locInfo = Array.from(new Set(result));
    perfScope?.end();
    return locInfo;
  }

  getCompletionEntryDetails(filename: String, offset: number, entryName: String): CompletionEntryDetails | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getCompletionEntryDetails', this.perfMetricLogFilePath) : undefined;
    const result = this.withFileCacheForQuery(filename, (fileCache) => {
      try {
        const codePointOffset = TextPositionUtils.utf16OffsetToCodePointOffset(fileCache.fileContent, offset);
        if (codePointOffset === undefined) {
          return undefined;
        }
        return new CompletionEntryDetails(
          global.es2panda._getCompletionEntryDetails(entryName, filename, fileCache.fileContext, codePointOffset)
        );
      } catch (error) {
        logger.error('failed to getCompletionEntryDetails by fileCache', error);
        return undefined;
      }
    });
    perfScope?.end();
    return result;
  }

  getApplicableRefactors(
    filename: String,
    kind: String,
    startPos: number,
    endPos: number
  ): ApplicableRefactorItemInfo[] | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getApplicableRefactors', this.perfMetricLogFilePath) : undefined;
    const result = this.withFileCacheForQuery(filename, (fileCache) => {
      try {
        const startCodePoint = TextPositionUtils.utf16OffsetToCodePointOffset(fileCache.fileContent, startPos);
        const endCodePoint = TextPositionUtils.utf16OffsetToCodePointOffset(fileCache.fileContent, endPos);
        if (startCodePoint === undefined || endCodePoint === undefined) {
          return undefined;
        }
        const refs = new LspApplicableRefactorInfo(global.es2panda._getApplicableRefactors(fileCache.fileContext, kind, startCodePoint, endCodePoint));
        return Array.from(new Set(refs.applicableRefactorInfo));
      } catch (error) {
        logger.error('failed to getApplicableRefactors by fileCache', error);
        return undefined;
      }
    });
    perfScope?.end();
    return result;
  }

  getEditsForRefactor(
    filename: string,
    refactorName: string,
    actionName: string,
    start: number,
    end: number,
    opts?: {
      userPrefsPtr?: KNativePointer | null;
      FormattingSettings?: KNativePointer | null;
    }
  ): LspRefactorEditInfo | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getEditsForRefactor', this.perfMetricLogFilePath) : undefined;
    let up = opts?.userPrefsPtr ?? BigInt(0);
    let fmt = opts?.FormattingSettings ?? BigInt(0);
    const result = this.withFileCacheForQuery(filename, (fileCache) => {
      const startCodePoint = TextPositionUtils.utf16OffsetToCodePointOffset(fileCache.fileContent, start);
      const endCodePoint = TextPositionUtils.utf16OffsetToCodePointOffset(fileCache.fileContent, end);
      if (startCodePoint === undefined || endCodePoint === undefined) {
        return undefined;
      }
      const refactor = new LspRefactorEditInfo(
        global.es2panda._getEditsForRefactor(
          fileCache.fileContext,
          refactorName,
          actionName,
          startCodePoint,
          endCodePoint,
          up,
          fmt
        )
      );
      let refactoredRenameSource: string | undefined;
      refactor.fileTextChanges.forEach((change) => {
        const source = this.convertTextChangesToUtf16(change.fileName, change.textChanges);
        if (change.fileName.valueOf() === refactor.renameFileName) {
          refactoredRenameSource = this.applyTextChanges(source, change.textChanges);
        }
      });
      if (refactor.renameFileName.length > 0 && refactor.renameLocation > 0) {
        const source = refactoredRenameSource ?? this.getFileSource(refactor.renameFileName);
        const renameLocation = TextPositionUtils.codePointOffsetToUtf16Offset(source, refactor.renameLocation);
        if (renameLocation === undefined) {
          return undefined;
        }
        refactor.renameLocation = renameLocation;
      }
      return refactor;
    });
    perfScope?.end();
    return result;
  }

  getClassConstructorInfo(filename: String, offset: number, properties: string[]): LspClassConstructorInfo | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getClassConstructorInfo', this.perfMetricLogFilePath) : undefined;
    const result = this.withFileCacheForQuery(filename, (fileCache) => {
      try {
        const codePointOffset = TextPositionUtils.utf16OffsetToCodePointOffset(fileCache.fileContent, offset);
        if (codePointOffset === undefined) {
          return undefined;
        }
        const constructorInfo = new LspClassConstructorInfo(
          global.es2panda._getClassConstructorInfo(
            fileCache.fileContext,
            codePointOffset,
            passStringArray(properties)
          )
        );
        constructorInfo.constructorInfoFileTextChanges.forEach((change) => {
          const changeFileName = change.fileName.valueOf();
          const source = this.normalizePathForComparison(changeFileName) ===
            this.normalizePathForComparison(filename.valueOf())
            ? fileCache.fileContent
            : this.getFileSource(changeFileName);
          change.constructorInfoTextChanges.forEach((textChange) =>
            this.convertTextSpanToUtf16(source, textChange.span_));
        });
        return constructorInfo;
      } catch (error) {
        logger.error('failed to getClassConstructorInfo by fileCache', error);
        return undefined;
      }
    });
    perfScope?.end();
    return result;
  }

  getSyntacticDiagnostics(filename: String): LspDiagsNode | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getSyntacticDiagnostics', this.perfMetricLogFilePath) : undefined;
    const fileName = this.normalizeDriveLetter(filename.valueOf());
    if ((this.filesMap?.size ?? 0) > 0) {
      const shouldRefreshDiagnostics = this.shouldRefreshDiagnosticsFor(fileName);
      const result = this.withFileCacheForQuery(
        fileName,
        (fileCache) => {
          try {
            const diagnostics = new LspDiagsNode(global.es2panda._getSyntacticDiagnostics(fileCache.fileContext));
            this.convertDiagnosticsToUtf16(fileCache.fileContent, diagnostics);
            this.markDiagnosticFile(fileName, diagnostics);
            return diagnostics;
          } catch (error) {
            logger.error('failed to getSyntacticDiagnostics by fileCache', error);
            return undefined;
          }
        },
        shouldRefreshDiagnostics
      );
      if (result) {
        this.pendingInitialDiagnosticFiles.delete(fileName);
      }
      perfScope?.end();
      return result;
    }

    let ptr: KPointer;
    const [cfg, ctx] = this.createContext(fileName, false) ?? [];
    if (!cfg || !ctx) {
      perfScope?.end();
      return;
    }
    try {
      ptr = global.es2panda._getSyntacticDiagnostics(ctx);
    } catch (error) {
      logger.error('failed to getSyntacticDiagnostics', error);
      perfScope?.end();
      return;
    } finally {
      this.destroyContext(cfg, ctx);
    }
    const result = new LspDiagsNode(ptr);
    this.convertDiagnosticsToUtf16(this.getFileSource(fileName), result);
    this.markDiagnosticFile(fileName, result);
    perfScope?.end();
    return result;
  }

  getSuggestionDiagnostics(filename: String): LspDiagsNode | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getSuggestionDiagnostics', this.perfMetricLogFilePath) : undefined;
    const result = this.withFileCacheForQuery(filename, (fileCache) => {
      try {
        const diagnostics = new LspDiagsNode(global.es2panda._getSuggestionDiagnostics(fileCache.fileContext));
        this.convertDiagnosticsToUtf16(fileCache.fileContent, diagnostics);
        return diagnostics;
      } catch (error) {
        logger.error('failed to getSuggestionDiagnostics by fileCache', error);
        return undefined;
      }
    });
    perfScope?.end();
    return result;
  }

  getQuickInfoAtPosition(filename: String, offset: number): LspQuickInfo | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getQuickInfoAtPosition', this.perfMetricLogFilePath) : undefined;
    const result = this.withFileCacheForQuery(filename, (fileCache) => {
      try {
        return new LspQuickInfo(global.es2panda._getQuickInfoAtPosition(filename, fileCache.fileContext, offset));
      } catch (error) {
        logger.error('failed to getQuickInfoAtPosition by fileCache', error);
        return undefined;
      }
    });
    perfScope?.end();
    return result;
  }

  private decodeDocumentHighlights(ptr: KPointer): LspDocumentHighlightsReferences {
    const result = new LspDocumentHighlightsReferences(ptr);
    result.documentHighlights.forEach((documentHighlight) => {
      documentHighlight.highlightSpans.forEach((highlight) => {
        const highlightSource = this.getFileSource(highlight.fileName.valueOf());
        this.convertTextSpanToUtf16(highlightSource, highlight.textSpan);
        this.convertTextSpanToUtf16(highlightSource, highlight.contextSpan);
      });
    });
    return result;
  }

  private getDocumentHighlightsFromFileCache(
    fileCache: mainFileCache,
    offset: number
  ): LspDocumentHighlightsReferences | undefined {
    try {
      const codePointOffset = TextPositionUtils.utf16OffsetToCodePointOffset(fileCache.fileContent, offset);
      if (codePointOffset === undefined) {
        return undefined;
      }
      const ptr = global.es2panda._getDocumentHighlights(fileCache.fileContext, codePointOffset);
      return this.decodeDocumentHighlights(ptr);
    } catch (error) {
      logger.error('failed to getDocumentHighlights by fileCache', error);
      return undefined;
    }
  }

  getDocumentHighlights(filename: String, offset: number): LspDocumentHighlightsReferences | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getDocumentHighlights', this.perfMetricLogFilePath) : undefined;
    const fileName = this.normalizeDriveLetter(filename.valueOf());
    if ((this.filesMap?.size ?? 0) > 0) {
      const result = this.withFileCacheForQuery(fileName, (fileCache) =>
        this.getDocumentHighlightsFromFileCache(fileCache, offset)
      );
      perfScope?.end();
      return result;
    }

    const source = this.getFileSource(fileName);
    const codePointOffset = TextPositionUtils.utf16OffsetToCodePointOffset(source, offset);
    if (codePointOffset === undefined) {
      perfScope?.end();
      return undefined;
    }
    let ptr: KPointer;
    const [cfg, ctx] = this.createContext(fileName) ?? [];
    if (!cfg || !ctx) {
      perfScope?.end();
      return;
    }
    try {
      global.es2panda._buildSymbolReferenceIndexForContextWithExternal(ctx);
      ptr = global.es2panda._getDocumentHighlights(ctx, codePointOffset);
    } catch (error) {
      logger.error('failed to getDocumentHighlights', error);
      perfScope?.end();
      return;
    } finally {
      this.destroyContext(cfg, ctx);
    }
    const result = this.decodeDocumentHighlights(ptr);
    perfScope?.end();
    return result;
  }

  getCompletionAtPosition(filename: String, offset: number): LspCompletionInfo | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getCompletionAtPosition', this.perfMetricLogFilePath) : undefined;
    const result = this.withFileCacheForQuery(filename, (fileCache) => {
      try {
        const codePointOffset = TextPositionUtils.utf16OffsetToCodePointOffset(fileCache.fileContent, offset);
        if (codePointOffset === undefined) {
          return undefined;
        }
        return new LspCompletionInfo(
          global.es2panda._getCompletionAtPosition(fileCache.fileContext, codePointOffset)
        );
      } catch (error) {
        logger.error('failed to getCompletionAtPosition by fileCache', error);
        return undefined;
      }
    });
    perfScope?.end();
    return result;
  }

  toLineColumnOffset(filename: String, offset: number): LspLineAndCharacter | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('toLineColumnOffset', this.perfMetricLogFilePath) : undefined;
    const result = this.withFileCacheForQuery(filename, (fileCache) => {
      try {
        return new LspLineAndCharacter(global.es2panda._toLineColumnOffset(fileCache.fileContext, offset));
      } catch (error) {
        logger.error('failed to toLineColumnOffset by fileCache', error);
        return undefined;
      }
    });
    perfScope?.end();
    return result;
  }

  getSafeDeleteInfo(filename: String, position: number): boolean | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getSafeDeleteInfo', this.perfMetricLogFilePath) : undefined;
    const result = this.withFileCacheForQuery(filename, (fileCache) => {
      try {
        return global.es2panda._getSafeDeleteInfo(fileCache.fileContext, position);
      } catch (error) {
        logger.error('failed to getSafeDeleteInfo by fileCache', error);
        return undefined;
      }
    });
    perfScope?.end();
    return result;
  }

  getTokenNative(filename: String, position: number): LspTokenNativeInfo {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getTokenNative', this.perfMetricLogFilePath) : undefined;
    const result = this.withFileCacheForQuery(filename, (fileCache) => {
      try {
        const typeInfo = new LspTokenTypeInfo(global.es2panda._getTokenTypes(fileCache.fileContext, position));
        if (typeof typeInfo.type === 'string' && typeInfo.type.includes('native')) {
          return new LspTokenNativeInfo(typeInfo.name, true);
        }
        return new LspTokenNativeInfo(typeInfo.name, false);
      } catch (error) {
        console.error(error);
        throw error;
      }
    });
    perfScope?.end();
    return result ?? new LspTokenNativeInfo();
  }

  // Extracts the identifier covering the given UTF-16 offset of the source: the
  // offset may point anywhere inside the identifier.
  private extractIdentifierAt(source: string, offset: number): string | undefined {
    if (offset < 0 || offset >= source.length) {
      return undefined;
    }
    let start = offset;
    while (start > 0 && /[A-Za-z0-9_$]/.test(source[start - 1])) {
      start--;
    }
    const match = source.substring(start).match(/^[A-Za-z_$][A-Za-z0-9_$]*/);
    return match !== null ? match[0] : undefined;
  }

  private buildFilteredRenameLocations(
    filename: String,
    offset: number,
    ptr: KPointer,
    queriedSource: string,
    activeContext?: KNativePointer
  ): LspRenameLocation[] {
    const result: LspRenameLocation[] = new NativePtrDecoder().decode(ptr).map((elPeer: KPointer) => {
      return new LspRenameLocation(elPeer);
    });

    // Renaming an aliased import only renames the alias occurrences: the symbol
    // reference index aggregates alias and declaration references under one symbol, so
    // the aggregated locations are filtered by the queried name and the original-name
    // locations stay untouched.
    const queriedName = this.extractIdentifierAt(queriedSource, offset);
    // The per-file source is read once: the aggregated rename locations may contain many
    // references inside the same file.
    const refSources = new Map<string, string>();
    const getRefSource = (refFileName: String): string => {
      const key = refFileName.valueOf();
      let source = refSources.get(key);
      if (source === undefined) {
        source = this.getFileSource(key);
        refSources.set(key, source);
      }
      return source;
    };
    const sameNameResult = queriedName
      ? result.filter((ref) => {
        const refSource = getRefSource(ref.fileName);
        const refUtf16Start = TextPositionUtils.codePointOffsetToUtf16Offset(refSource, ref.start);
        return refUtf16Start !== undefined && this.extractIdentifierAt(refSource, refUtf16Start) === queriedName;
      })
      : result;

    const tempDeclContexts = new Map<string, [Config, KNativePointer] | null>();
    try {
      sameNameResult.forEach((ref) => {
        const nodeInfoTemp: NodeInfo[] | undefined = this.getNodeInfos(
          filename,
          ref.fileName,
          ref.start,
          activeContext,
          tempDeclContexts
        );
        if (nodeInfoTemp !== undefined && nodeInfoTemp.length > 0) {
          ref.nodeInfos = nodeInfoTemp;
        }
        this.convertRenameLocationToUtf16(ref);
      });
    } finally {
      this.destroyTempDeclContexts(tempDeclContexts);
    }

    return Array.from(new Set(sameNameResult));
  }

  private findRenameLocationsFromFileCache(filename: String, offset: number): LspRenameLocation[] | undefined {
    return this.withFileCacheForQuery(filename, (fileCache) => {
      const codePointOffset = TextPositionUtils.utf16OffsetToCodePointOffset(fileCache.fileContent, offset);
      if (codePointOffset === undefined) {
        return undefined;
      }
      const cachedPtr = global.es2panda._findRenameLocationsFromIndex(fileCache.fileContext, codePointOffset);
      return this.buildFilteredRenameLocations(filename, offset, cachedPtr, fileCache.fileContent, fileCache.fileContext);
    });
  }

  findRenameLocations(filename: String, offset: number, nodeInfos?: NodeInfo[]): LspRenameLocation[] | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('findRenameLocations', this.perfMetricLogFilePath) : undefined;
    if (nodeInfos) {
      const location =
        this.getAtPositionByNodeInfos(filename, nodeInfos, 'renameLocation') as LspRenameLocation | undefined;
      const result = location ? [location] : [];
      result.forEach((ref) => this.convertRenameLocationToUtf16(ref));
      perfScope?.end();
      return result;
    }

    const isWindows = typeof process !== 'undefined' && process.platform === 'win32';
    filename = isWindows ? filename.replace(/\//g, '\\') : filename;
    if ((this.filesMap?.size ?? 0) > 0) {
      const locations = this.findRenameLocationsFromFileCache(filename, offset);
      perfScope?.end();
      return locations;
    }

    const queriedSource = this.getFileSource(filename.valueOf());
    const codePointOffset = TextPositionUtils.utf16OffsetToCodePointOffset(queriedSource, offset);
    if (codePointOffset === undefined) {
      perfScope?.end();
      return undefined;
    }
    const [cfg, ctx] = this.createContextForCrossModule(filename) ?? [];
    if (!cfg || !ctx) {
      perfScope?.end();
      return;
    }
    let ptr: KPointer;
    try {
      global.es2panda._buildSymbolReferenceIndexForContextWithExternal(ctx);
      ptr = global.es2panda._findRenameLocationsFromIndex(ctx, codePointOffset);
    } finally {
      this.destroyContext(cfg, ctx);
    }
    const uniqueResult = this.buildFilteredRenameLocations(filename, offset, ptr, queriedSource);
    perfScope?.end();
    return uniqueResult;
  }

  getRenameInfo(filename: String, offset: number): LspRenameInfoType | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getRenameInfo', this.perfMetricLogFilePath) : undefined;
    const result = this.withFileCacheForQuery(filename, (fileCache) => {
      try {
        const codePointOffset = TextPositionUtils.utf16OffsetToCodePointOffset(fileCache.fileContent, offset);
        if (codePointOffset === undefined) {
          return undefined;
        }
        const ptr = global.es2panda._getRenameInfo(fileCache.fileContext, codePointOffset, this.pandaLibPath);
        const success = global.es2panda._getRenameInfoIsSuccess(ptr);
        if (!success) {
          return new LspRenameInfoFailure(global.es2panda._getRenameInfoFailure(ptr));
        }
        const renameInfo = new LspRenameInfoSuccess(global.es2panda._getRenameInfoSuccess(ptr));
        this.convertTextSpanToUtf16(fileCache.fileContent, renameInfo.triggerSpan);
        return renameInfo;
      } catch (error) {
        logger.error('failed to getRenameInfo by fileCache', error);
        return undefined;
      }
    });
    perfScope?.end();
    return result;
  }

  getSpanOfEnclosingComment(filename: String, offset: number, onlyMultiLine: boolean): LspTextSpan | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getSpanOfEnclosingComment', this.perfMetricLogFilePath) : undefined;
    const result = this.withFileCacheForQuery(filename, (fileCache) => {
      try {
        return new LspTextSpan(global.es2panda._getSpanOfEnclosingComment(fileCache.fileContext, offset, onlyMultiLine));
      } catch (error) {
        logger.error('failed to getSpanOfEnclosingComment by fileCache', error);
        return undefined;
      }
    });
    perfScope?.end();
    return result;
  }

  getCodeFixesAtPosition(
    filename: String,
    start: number,
    end: number,
    errorCodes: number[]
  ): CodeFixActionInfo[] | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getCodeFixesAtPosition', this.perfMetricLogFilePath) : undefined;
    const result = this.withFileCacheForQuery(filename, (fileCache) => {
      try {
        const startCodePoint = TextPositionUtils.utf16OffsetToCodePointOffset(fileCache.fileContent, start);
        const endCodePoint = TextPositionUtils.utf16OffsetToCodePointOffset(fileCache.fileContent, end);
        if (startCodePoint === undefined || endCodePoint === undefined) {
          return undefined;
        }
        const codeFixActionInfoList = new CodeFixActionInfoList(
          global.es2panda._getCodeFixesAtPosition(
            fileCache.fileContext,
            startCodePoint,
            endCodePoint,
            new Int32Array(errorCodes),
            errorCodes.length
          )
        );
        const codeFixActionInfos: CodeFixActionInfo[] = [];
        codeFixActionInfos.push(...codeFixActionInfoList.codeFixActionInfos);
        this.convertCodeFixActionsToUtf16(codeFixActionInfos);
        // Independent fixes may propose the same import action for one diagnostic
        // (ImportFixes and FixImportSource both handle the unresolved-reference code);
        // one proposal is kept - the one carrying the declaration source metadata.
        // Actions that only share a description (for example per-occurrence UI plugin
        // suggestions) differ in their text changes and are all kept.
        const actionIdentity = (action: CodeFixActionInfo): string =>
          `${action.description.valueOf()}#${action.changes
            .map((change) =>
              `${change.fileName.valueOf()}|${change.textChanges
                .map((edit) => `${edit.span.start}:${edit.span.length}:${edit.newText.valueOf()}`)
                .join(',')}`
            )
            .join(';')}`;
        const byIdentity = new Map<string, CodeFixActionInfo>();
        codeFixActionInfos.forEach((action) => {
          const key = actionIdentity(action);
          const existing = byIdentity.get(key);
          if (existing === undefined || (existing.additionalMessage_ === '' && action.additionalMessage_ !== '')) {
            byIdentity.set(key, action);
          }
        });
        return Array.from(byIdentity.values());
      } catch (error) {
        logger.error('failed to getCodeFixesAtPosition by fileCache', error);
        return undefined;
      }
    });
    perfScope?.end();
    return result;
  }

  provideInlayHints(filename: String, span: TextSpan): LspInlayHint[] | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('provideInlayHints', this.perfMetricLogFilePath) : undefined;
    const result = this.withFileCacheForQuery(filename, (fileCache) => {
      try {
        const nativeSpan = global.es2panda._createTextSpan(span.start, span.length);
        const inlayHintList = new LspInlayHintList(global.es2panda._getInlayHintList(fileCache.fileContext, nativeSpan));
        const inlayHints: LspInlayHint[] = [];
        inlayHints.push(...inlayHintList.inlayHints);
        return inlayHints;
      } catch (error) {
        logger.error('failed to provideInlayHints by fileCache', error);
        return undefined;
      }
    });
    perfScope?.end();
    return result;
  }

  getSignatureHelpItems(filename: String, offset: number): LspSignatureHelpItems | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getSignatureHelpItems', this.perfMetricLogFilePath) : undefined;
    const result = this.withFileCacheForQuery(filename, (fileCache) => {
      try {
        return new LspSignatureHelpItems(global.es2panda._getSignatureHelpItems(fileCache.fileContext, offset));
      } catch (error) {
        logger.error('failed to getSignatureHelpItems by fileCache', error);
        return undefined;
      }
    });
    perfScope?.end();
    return result;
  }

  // Use AST cache start
  private getFileDependencies(inputs: string[], output: string): void {
    let depInputContent = '';
    let outputFile: string = output;
    let depAnalyzerPath: string = path.join(this.pandaBinPath, 'dependency_analyzer');
    let depInputFile = path.join(this.cacheDir, 'depInput.txt');
    inputs.forEach((file) => {
      depInputContent += file + os.EOL;
    });
    fs.writeFileSync(depInputFile, depInputContent);
    ensurePathExists(outputFile);
    const result = child_process.spawnSync(
      depAnalyzerPath,
      [`@${depInputFile}`, `--output=${output}`, `--arktsconfig=${this.defaultArkTsConfig}`],
      {
        encoding: 'utf-8',
        windowsHide: true
      }
    );
    if (result.error || result.status !== 0) {
      console.error('getFileDependencies failed: ', result.stderr || result.error);
    }
  }

  // Collect circular dependencies, like: A→B→C→A
  private findStronglyConnectedComponents(graph: FileDepsInfo): Map<string, Set<string>> {
    const adjacencyList: Record<string, string[]> = {};
    const reverseAdjacencyList: Record<string, string[]> = {};
    const allNodes = new Set<string>();

    for (const node in graph.dependencies) {
      allNodes.add(node);
      graph.dependencies[node].forEach((dep) => allNodes.add(dep));
    }
    for (const node in graph.dependants) {
      allNodes.add(node);
      graph.dependants[node].forEach((dep) => allNodes.add(dep));
    }

    Array.from(allNodes).forEach((node) => {
      adjacencyList[node] = graph.dependencies[node] || [];
      reverseAdjacencyList[node] = graph.dependants[node] || [];
    });

    const visited = new Set<string>();
    const order: string[] = [];

    function dfs(node: string): void {
      visited.add(node);
      for (const neighbor of adjacencyList[node]) {
        if (!visited.has(neighbor)) {
          dfs(neighbor);
        }
      }
      order.push(node);
    }

    Array.from(allNodes).forEach((node) => {
      if (!visited.has(node)) {
        dfs(node);
      }
    });

    visited.clear();
    const components = new Map<string, Set<string>>();

    function reverseDfs(node: string, component: Set<string>): void {
      visited.add(node);
      component.add(node);
      for (const neighbor of reverseAdjacencyList[node]) {
        if (!visited.has(neighbor)) {
          reverseDfs(neighbor, component);
        }
      }
    }

    for (let i = order.length - 1; i >= 0; i--) {
      const node = order[i];
      if (!visited.has(node)) {
        const component = new Set<string>();
        reverseDfs(node, component);
        if (component.size > 1) {
          const sortedFiles = Array.from(component).sort();
          const hashKey = createHash(sortedFiles.join('|'));
          components.set(hashKey, component);
        }
      }
    }

    return components;
  }

  private getJobDependencies(fileDeps: string[], cycleFiles: Map<string, string[]>): Set<string> {
    let depJobList: Set<string> = new Set<string>();
    fileDeps.forEach((file) => {
      if (!cycleFiles.has(file)) {
        depJobList.add('0' + file);
      } else {
        cycleFiles.get(file)?.forEach((f) => {
          depJobList.add(f);
        });
      }
    });

    return depJobList;
  }

  private getJobDependants(fileDeps: string[], cycleFiles: Map<string, string[]>): Set<string> {
    let depJobList: Set<string> = new Set<string>();
    fileDeps.forEach((file) => {
      if (matchDeclSuffix(file) === undefined) {
        depJobList.add('1' + file);
      }
      if (cycleFiles.has(file)) {
        cycleFiles.get(file)?.forEach((f) => {
          depJobList.add(f);
        });
      } else {
        depJobList.add('0' + file);
      }
    });

    return depJobList;
  }

  // Source files behind a module's interop declarations: dynamic interop sources even when
  // the module's declared language is 1.2 (a 1.2 module may still host dynamic interop
  // entries). Derived from the arktsconfig 'dependencies' sourceFilePath fields, which the
  // config generator already materializes from the same decl manifest (parseDeclFile) and
  // getDynamicDeclDependencies caches - no additional manifest I/O here. Configs are
  // deduplicated (moduleInfos is keyed per source file, N files share one config).
  // Known boundary: only sources with a generated declaration are covered; a dynamic file
  // that is not an interop entry (no declaration, no manifest entry) is not excluded.
  // The set is rebuilt on update() (Sync Now); before the first build / after a clean the
  // manifest-derived dependencies are absent and the filter degrades to the pre-fix
  // behavior (never worse), until the next config sync materializes them.
  private dynamicInteropSources: Set<string> | undefined;

  private getDynamicInteropSources(): Set<string> {
    if (this.dynamicInteropSources !== undefined) {
      return this.dynamicInteropSources;
    }
    const sources = new Set<string>();
    this.getArkTsConfigFiles().forEach((arktsConfigFile) => {
      const dependencies = this.getDynamicDeclDependencies(arktsConfigFile);
      if (!dependencies) {
        return;
      }
      const baseUrl = this.arkTsConfigBaseUrls.get(arktsConfigFile);
      if (baseUrl === undefined) {
        return;
      }
      Object.values(dependencies).forEach((entry) => {
        const sourceFilePath = entry?.sourceFilePath;
        if (!sourceFilePath) {
          return;
        }
        const abs = path.isAbsolute(sourceFilePath) ? sourceFilePath : path.resolve(baseUrl, sourceFilePath);
        sources.add(this.normalizePathForComparison(abs));
      });
    });
    this.dynamicInteropSources = sources;
    return sources;
  }

  // A file belongs to the static (ArkTS 1.2) compilation set. A dynamic (1.1) source must
  // NOT become a root file of the static simultaneous context, or a static->dynamic import
  // binds to the in-context source program instead of resolving through the arktsconfig
  // declaration mapping (.d.ets/.d.ats).
  // - hybrid module: per-file 'use static' / '.ats' decides;
  // - 1.2 module: a file with 'use static' is static; a file without the directive is a
  //   dynamic interop source only when the declaration dependencies list it as a source
  //   (a pure 1.2 file may legitimately omit the redundant directive, so absence alone is
  //   not enough to exclude it);
  // - 1.1 module: never static (short-circuits before any file read).
  private isStaticArkTsSource(file: string): boolean {
    const language = this.moduleInfos[file]?.language;
    if (language !== LANGUAGE_VERSION.ARKTS_HYBRID && language !== LANGUAGE_VERSION.ARKTS_1_2) {
      return false;
    }
    if (getFileLanguageVersion(file, this.getFileSource(file)) === LANGUAGE_VERSION.ARKTS_1_2) {
      return true;
    }
    return language === LANGUAGE_VERSION.ARKTS_1_2 &&
      !this.getDynamicInteropSources().has(this.normalizePathForComparison(file));
  }

  // Root files for the shared static simultaneous context: only static sources qualify.
  // A default config with no static source (e.g. a pure dynamic module) still needs a
  // non-empty root set for the context; fall back to the candidates there (that scenario
  // has no static consumer, so the shadowing problem does not apply).
  private selectStaticRootFiles(candidates: string[]): string[] {
    const staticFiles = candidates.filter((file) => this.isStaticArkTsSource(file));
    return staticFiles.length > 0 ? staticFiles : candidates;
  }

  private collectCompileJobs(jobs: Record<string, Job>, isValid: boolean = false): void {
    let entryFileList: string[] = Object.keys(this.moduleInfos).filter((file) => this.isStaticArkTsSource(file));
    this.getFileDependencies(entryFileList, this.fileDependencies);
    const data = fs.readFileSync(this.fileDependencies, 'utf-8');
    let fileDepsInfo: FileDepsInfo = JSON.parse(data) as FileDepsInfo;

    Object.keys(fileDepsInfo.dependants).forEach((file) => {
      if (!(file in fileDepsInfo.dependencies)) {
        fileDepsInfo.dependencies[file] = [];
      }
    });

    let cycleGroups = this.findStronglyConnectedComponents(fileDepsInfo);

    let cycleFiles: Map<string, string[]> = new Map<string, string[]>();
    cycleGroups.forEach((value: Set<string>, key: string) => {
      value.forEach((file) => {
        cycleFiles.set(file, [key]);
      });
    });

    Object.entries(fileDepsInfo.dependencies).forEach(([key, value]) => {
      let dependencies = this.getJobDependencies(value, cycleFiles);
      if (cycleFiles.has(key)) {
        const externalProgramJobIds = cycleFiles.get(key)!;
        externalProgramJobIds.forEach((id) => {
          let fileList: string[] = Array.from(cycleGroups.get(id)!);
          this.createExternalProgramJob(id, fileList, jobs, dependencies, isValid, true);
        });
      } else {
        const id = '0' + key;
        let fileList: string[] = [key];
        this.createExternalProgramJob(id, fileList, jobs, dependencies, isValid);
      }
    });

    Object.entries(fileDepsInfo.dependants).forEach(([key, value]) => {
      const dependants = this.getJobDependants(value, cycleFiles);
      const jobIds = cycleFiles.has(key) ? cycleFiles.get(key)! : ['0' + key];

      jobIds.forEach((jobId) => {
        const currentDependants = new Set(dependants);
        jobs[jobId].dependants.forEach((dep) => currentDependants.add(dep));
        currentDependants.delete(jobId);
        jobs[jobId].dependants = Array.from(currentDependants);
      });
    });
  }

  private createExternalProgramJob(
    id: string,
    fileList: string[],
    jobs: Record<string, Job>,
    dependencies: Set<string>,
    isValid: boolean,
    isInCycle?: boolean
  ): void {
    if (dependencies.has(id)) {
      dependencies.delete(id);
    }
    if (jobs[id]) {
      const existingJob = jobs[id];
      const mergedFileList = [...new Set([...existingJob.fileList, ...fileList])];
      const mergedDependencies = [...new Set([...existingJob.dependencies, ...Array.from(dependencies)])];
      const mergedIsInCycle = existingJob.isInCycle || isInCycle;

      existingJob.fileList = mergedFileList;
      existingJob.dependencies = mergedDependencies;
      existingJob.isInCycle = mergedIsInCycle;
    } else {
      jobs[id] = {
        id,
        fileList,
        isDeclFile: true,
        isInCycle,
        dependencies: Array.from(dependencies),
        dependants: [],
        isValid
      };
    }
  }

  private addJobToQueues(job: Job, queues: Job[]): void {
    if (queues.some((j) => j.id === job.id)) {
      return;
    }
    queues.push(job);
  }

  private initCompileQueues(jobs: Record<string, Job>, queues: Job[], dependantJobs?: Record<string, Job>): void {
    Object.values(jobs).forEach((job) => {
      if (job.dependencies.length === 0) {
        if (dependantJobs && job.id in dependantJobs) {
          job.isValid = false;
          this.invalidateFileCache(job.fileList);
        }
        this.addJobToQueues(job, queues);
      }
    });
  }

  private initGlobalContext(jobs: Record<string, Job>): void {
    let files: string[] = [];
    Object.entries(jobs).forEach(([key, job]) => {
      for (let i = 0; i < job.fileList.length; i++) {
        files.push(job.fileList[i]);
      }
    });

    if (files.length === 0) {
      return;
    }

    let ets2pandaCmd: string[] = [
      '_',
      '--extension',
      'ats',
      '--arktsconfig',
      this.defaultArkTsConfig,
      Object.keys(this.moduleInfos)[0]
    ];

    this.globalLspDriverHelper = new LspDriverHelper();
    this.globalLspDriverHelper.memInitialize(this.pandaLibPath);
    this.globalConfig = this.globalLspDriverHelper.createCfg(ets2pandaCmd, files[0], this.pandaLibPath);
    this.globalContextPtr = this.globalLspDriverHelper.createGlobalContext(this.globalConfig.peer, files, files.length);
  }

  private updateQueues(
    jobs: Record<string, Job>,
    queues: Job[],
    jobId: string,
    dependantJobs?: Record<string, Job>
  ): void {
    const completedJob = jobs[jobId];
    completedJob.dependants.forEach((depJobId) => {
      const depJob = jobs[depJobId];
      if (!depJob) {
        return;
      }
      const depIndex = depJob.dependencies.indexOf(jobId);
      if (depIndex === -1) {
        return;
      }
      depJob.dependencies.splice(depIndex, 1);
      if (depJob.dependencies.length > 0) {
        return;
      }
      this.processCompletedDependencies(depJob, queues, dependantJobs);
    });
  }

  private processCompletedDependencies(depJob: Job, queues: Job[], dependantJobs?: Record<string, Job>): void {
    if (dependantJobs && depJob.id in dependantJobs) {
      depJob.isValid = false;
      this.invalidateFileCache(depJob.fileList);
    }
    this.addJobToQueues(depJob, queues);
  }

  private invalidateFileCache(fileList: string[]): void {
    fileList.forEach((file) => {
      global.es2pandaPublic._InvalidateFileCache(this.globalContextPtr!, file);
    });
  }

  private dealWithJob(jobs: Record<string, Job>, queues: Job[]): void {
    let job: Job | undefined;
    let jobInfo: JobInfo | undefined;
    while (queues.length > 0) {
      job = queues.shift()!;
      jobInfo = {
        id: job.id,
        filePath: job.fileList[0],
        arktsConfigFile: Object.prototype.hasOwnProperty.call(this.moduleInfos, job.fileList[0])
          ? this.moduleInfos[job.fileList[0]].arktsConfigFile
          : this.defaultArkTsConfig,
        globalContextPtr: this.globalContextPtr!,
        buildConfig: Object.values(this.buildConfigs)[0],
        isValid: job.isValid
      };
      this.compileExternalProgram(jobInfo);
      this.updateQueues(jobs, queues, job.id);
    }
  }

  public compileKits(kitfiles: string[]): void {
    if (kitfiles.length === 0) {
      logger.error('SDK directory not found.');
      return;
    }
    const ets2pandaCmd: string[] = formEts2pandaCmd(this.defaultArkTsConfig, kitfiles[0], true);
    let lspDriverHelper = new LspDriverHelper();
    let config = lspDriverHelper.createCfg(ets2pandaCmd, kitfiles[0]);
    const ctx = lspDriverHelper.createContextSimultaneousModeForLsp(config.peer, kitfiles.length, kitfiles, true);
    this.lspDriverHelper.proceedToState(Es2pandaContextState.ES2PANDA_STATE_PARSED, ctx);
    this.lspDriverHelper.proceedToState(Es2pandaContextState.ES2PANDA_STATE_BOUND, ctx);
    global.es2panda._collectApiInfo(ctx);
    this.destroyContext(config, ctx);
  }

  // SDK validation keeps one simultaneous context per diagnostic state and
  // switches the active declaration file through the incremental API.
  public initSdkValidatorCache(validationFiles: string[], targetState: Es2pandaContextState): void {
    const files = Array.from(new Set(validationFiles.map((file) => this.normalizeDriveLetter(path.resolve(file)))));
    if (files.length === 0) {
      throw new Error('SDK validation files not found.');
    }
    if (
      targetState !== Es2pandaContextState.ES2PANDA_STATE_PARSED &&
      targetState !== Es2pandaContextState.ES2PANDA_STATE_CHECKED
    ) {
      throw new Error('SDK validator target state must be PARSED or CHECKED.');
    }
    if (this.filesMap.size !== 0) {
      throw new Error('Cannot initialize SDK validator cache after another AST cache.');
    }
    const ets2pandaCmd = formEts2pandaCmd(this.defaultArkTsConfig, files[0], true);
    const config = this.lspDriverHelper.createCfg(ets2pandaCmd, files[0]);
    let ctx: KNativePointer | undefined;
    try {
      ctx = this.lspDriverHelper.createContextSimultaneousModeForLsp(config.peer, files.length, files, true);
      const pluginContext = PluginDriver.getInstance().getPluginContext();
      pluginContext.setCodingFilePath(files[0]);
      pluginContext.setProjectConfig(config);
      pluginContext.setContextPtr(ctx);
      this.lspDriverHelper.proceedToState(Es2pandaContextState.ES2PANDA_STATE_PARSED, ctx);
      PluginDriver.getInstance().runPluginHook(PluginHook.PARSED);
      if (targetState === Es2pandaContextState.ES2PANDA_STATE_CHECKED) {
        this.lspDriverHelper.proceedToState(Es2pandaContextState.ES2PANDA_STATE_CHECKED, ctx);
        PluginDriver.getInstance().runPluginHook(PluginHook.CHECKED);
      }
      const content = fs.readFileSync(files[0], 'utf8');
      const ret = global.es2pandaPublic._IncrementalPrepareProgram(ctx, files[0], content, 0);
      if (ret !== 1) {
        throw new Error(`Failed to select SDK declaration file: ${files[0]}`);
      }
      this.filesMap.set(files[0], {
        fileContent: content,
        fileConfig: config,
        fileContext: ctx,
        fileHash: this.computeContentHash(content),
        arktsConfigPath: this.defaultArkTsConfig
      });
    } catch (error) {
      if (ctx !== undefined) {
        this.destroyContext(config, ctx);
      } else {
        this.lspDriverHelper.destroyConfig(config);
      }
      throw error;
    }
  }

  public prepareSdkValidatorFile(fileName: string): void {
    if (!fs.existsSync(fileName) || fs.statSync(fileName).isDirectory()) {
      throw new Error(`SDK declaration file not found: ${fileName}`);
    }
    if (this.filesMap.size !== 1) {
      throw new Error('SDK validator cache is not initialized.');
    }
    const filePath = this.normalizeDriveLetter(path.resolve(fileName));
    const source = fs.readFileSync(filePath, 'utf8');
    const hash = this.computeContentHash(source);
    const [activeFilePath, activeFileCache] = Array.from(this.filesMap.entries())[0];
    if (activeFilePath === filePath && activeFileCache.fileHash === hash) {
      return;
    }
    const ret = global.es2pandaPublic._IncrementalPrepareProgram(activeFileCache.fileContext, filePath, source, 0);
    if (ret !== 1) {
      throw new Error(`SDK declaration file was not compiled in the validator cache: ${filePath}`);
    }
    this.filesMap.clear();
    this.filesMap.set(filePath, {
      fileContent: source,
      fileConfig: activeFileCache.fileConfig,
      fileContext: activeFileCache.fileContext,
      fileHash: hash,
      arktsConfigPath: activeFileCache.arktsConfigPath
    });
  }

  private groupFilesByArkTsConfig(files: string[]): Map<string, string[]> {
    const filesByConfig = new Map<string, string[]>();
    files.forEach((file) => {
      const arktsConfig = this.getModuleInfo(file)?.arktsConfigFile ?? this.defaultArkTsConfig;
      const group = filesByConfig.get(arktsConfig) ?? [];
      group.push(file);
      filesByConfig.set(arktsConfig, group);
    });
    return filesByConfig;
  }

  private setPrimaryPluginContext(primaryFile: string, config: Config, ctx: KPointer, initPlugins: boolean): void {
    if (initPlugins) {
      const packageName = this.getModuleInfo(primaryFile)?.packageName;
      const buildConfig = packageName ? this.buildConfigs[packageName] : this.defaultBuildConfig;
      if (buildConfig !== undefined) {
        PluginDriver.getInstance().initPlugins(buildConfig);
      }
    }
    PluginDriver.getInstance().getPluginContext().setCodingFilePath(primaryFile);
    PluginDriver.getInstance().getPluginContext().setProjectConfig(config);
    PluginDriver.getInstance().getPluginContext().setContextPtr(ctx);
  }

  private indexSingleSecondaryModuleForAstCache(
    lspDriverHelper: LspDriverHelper,
    arktsConfigFile: string,
    moduleFiles: string[]
  ): boolean {
    let moduleConfig: Config | undefined;
    let moduleCtx: KPointer | undefined;
    let ctxDestroyed = false;
    try {
      const moduleCmd = formEts2pandaCmd(arktsConfigFile, moduleFiles[0], true, LSP_OPTIONS);
      moduleConfig = lspDriverHelper.createCfg(moduleCmd, moduleFiles[0]);
      moduleCtx = lspDriverHelper.createContextSimultaneousModeForLsp(
        moduleConfig.peer,
        moduleFiles.length,
        moduleFiles,
        true
      );
      this.setPrimaryPluginContext(moduleFiles[0], moduleConfig, moduleCtx, true);
      try {
        this.lspDriverHelper.proceedToState(Es2pandaContextState.ES2PANDA_STATE_PARSED, moduleCtx);
      } catch (error) {
        // LspDriverHelper.proceedToState destroys the context before rethrowing.
        ctxDestroyed = true;
        throw error;
      }
      PluginDriver.getInstance().runPluginHook(PluginHook.PARSED);
      try {
        this.lspDriverHelper.proceedToState(Es2pandaContextState.ES2PANDA_STATE_CHECKED, moduleCtx);
      } catch (error) {
        ctxDestroyed = true;
        throw error;
      }
      PluginDriver.getInstance().runPluginHook(PluginHook.CHECKED);
      global.es2panda._buildSymbolReferenceIndexForContextWithExternal(moduleCtx);
      return true;
    } catch (error) {
      logger.warn(`indexSecondaryModulesForAstCache failed for ${arktsConfigFile}: ${String(error)}`);
      return false;
    } finally {
      if (moduleCtx !== undefined) {
        PluginDriver.getInstance().runPluginHook(PluginHook.CLEAN);
        if (!ctxDestroyed) {
          lspDriverHelper.destroyContext(moduleCtx);
        }
      }
      if (moduleConfig !== undefined) {
        lspDriverHelper.destroyConfig(moduleConfig);
      }
    }
  }

  private indexSecondaryModulesForAstCache(lspDriverHelper: LspDriverHelper, filesByConfig: Map<string, string[]>): boolean {
    let attemptedAny = false;
    for (const [arktsConfigFile, moduleFiles] of filesByConfig.entries()) {
      if (this.hasSameArkTsConfig(arktsConfigFile, this.defaultArkTsConfig) || moduleFiles.length === 0) {
        continue;
      }
      // Secondary module setup initializes its plugins before compilation can fail, so any
      // attempted secondary module requires restoring the primary module's plugins afterward.
      attemptedAny = true;
      this.indexSingleSecondaryModuleForAstCache(lspDriverHelper, arktsConfigFile, moduleFiles);
    }
    return attemptedAny;
  }

  private recordInitialFileStates(defaultFiles: string[], allFiles: string[]): void {
    this.compiledFileHashes.clear();
    this.compiledFileConfigs = new Map();
    this.loadedArkTsConfigs = new Set([this.normalizePathForComparison(this.defaultArkTsConfig)]);
    this.loadedDeclBindings = new Map();
    this.configSwitchCount = 0;
    if (this.defaultArkTsConfig) {
      this.recordLoadedDeclBindings(this.defaultArkTsConfig);
    }
    this.diagnosticFiles.clear();
    this.pendingInitialDiagnosticFiles.clear();
    // Only defaultFiles reside in the primary simultaneous context; secondary modules are
    // destroyed after indexing and intentionally remain uncached until their first query.
    for (let i = 0; i < defaultFiles.length; ++i) {
      if (!fs.existsSync(defaultFiles[i]) || fs.statSync(defaultFiles[i]).isDirectory()) {
        continue;
      }
      // computeContentHash normalizes line endings internally.
      const rawContent = fs.readFileSync(defaultFiles[i], 'utf8');
      this.compiledFileHashes.set(defaultFiles[i], this.computeContentHash(rawContent));
      this.compiledFileConfigs.set(defaultFiles[i], this.defaultArkTsConfig);
    }
    for (let i = 0; i < allFiles.length; ++i) {
      if (!fs.existsSync(allFiles[i]) || fs.statSync(allFiles[i]).isDirectory()) {
        continue;
      }
      this.pendingInitialDiagnosticFiles.add(allFiles[i]);
    }
  }

  // AST caching is not enabled by default.
  // Call `initAstCache` before invoking the language service interface to enable AST cache
  public initAstCache(): void {
    // Collect all the exported API in the SDK.
    this.compileKits(this.kitFiles);
    const files: string[] = Array.from(Object.keys(this.moduleInfos)).map((file) => this.normalizeDriveLetter(file));
    const filesByConfig = this.groupFilesByArkTsConfig(files);
    const defaultFilesEntry = Array.from(filesByConfig.entries()).find(([cfgPath]) =>
      this.hasSameArkTsConfig(cfgPath, this.defaultArkTsConfig)
    );
    // Only static (ArkTS 1.2) sources become root files of the shared simultaneous context.
    // A hybrid module's dynamic (1.1) sources stay out so a static->dynamic import resolves
    // through the arktsconfig declaration mapping (.d.ets/.d.ats) from the first query,
    // instead of binding to the in-context source program until an idle recycle rebuilds.
    // Uses the module-level language (same predicate as collectCompileJobs) so a pure 1.2
    // module's files qualify even without a per-file 'use static' directive.
    const candidateDefaultFiles = defaultFilesEntry ? defaultFilesEntry[1] : files;
    const defaultFiles = this.selectStaticRootFiles(candidateDefaultFiles);
    const primaryFile = defaultFiles[0] ?? files[0];
    const ets2pandaCmd: string[] = formEts2pandaCmd(this.defaultArkTsConfig, primaryFile, true, LSP_OPTIONS);
    const lspDriverHelper = new LspDriverHelper();
    // Index dynamic decls and secondary modules before creating the primary simultaneous
    // context so only one context/PhaseManager/EHeap::Scope is active at a time.
    const prevIndexedDeclsCount = this.indexedDynamicDecls.size;
    this.indexProjectDynamicDecls();
    const indexedSecondaryModules = this.indexSecondaryModulesForAstCache(lspDriverHelper, filesByConfig);
    const needsPluginReinit = indexedSecondaryModules || this.indexedDynamicDecls.size > prevIndexedDeclsCount;
    const config = lspDriverHelper.createCfg(ets2pandaCmd, primaryFile);
    const ctx = lspDriverHelper.createContextSimultaneousModeForLsp(config.peer, defaultFiles.length, defaultFiles, true);
    this.setPrimaryPluginContext(primaryFile, config, ctx, needsPluginReinit);
    this.lspDriverHelper.proceedToState(Es2pandaContextState.ES2PANDA_STATE_PARSED, ctx);
    PluginDriver.getInstance().runPluginHook(PluginHook.PARSED);
    this.lspDriverHelper.proceedToState(Es2pandaContextState.ES2PANDA_STATE_CHECKED, ctx);
    PluginDriver.getInstance().runPluginHook(PluginHook.CHECKED);
    global.es2panda._buildSymbolReferenceIndexForContextWithExternal(ctx);
    this.recordInitialFileStates(defaultFiles, files);
    const content = fs.readFileSync(primaryFile, 'utf8').replace(/\r\n/g, '\n');
    // The simultaneous context carries no single-file source; prepare it for primaryFile
    // (mirroring restoreFileCacheForQuery) so the first query hitting the cache reads a
    // valid program instead of an empty SourceCode.
    const ret = global.es2pandaPublic._IncrementalPrepareProgram(ctx, primaryFile, content, 0);
    if (ret !== 0 && ret !== 1) {
      logger.error('initAstCache prepare failed for ' + primaryFile + ', ret: ' + ret);
      this.refreshBaselineRss('initAstCache main file prepare failed');
      return;
    }
    if (ret === 0) {
      this.proceedPreparedContext(primaryFile, ctx, true);
      this.tryBuildSymbolReferenceIndex(primaryFile, ctx);
    }
    this.filesMap.set(primaryFile, {
      fileContent: content,
      fileConfig: config,
      fileContext: ctx,
      fileHash: this.computeContentHash(content),
      arktsConfigPath: this.defaultArkTsConfig
    });
    this.diagnosticsOwnerFile = primaryFile;
    // The AST cache and the main-file warm-up above are expected steady-state
    // residents: record them into the baseline so the memory guard only measures
    // growth beyond the warm state instead of re-counting the cache on every check.
    this.refreshBaselineRss('initAstCache completed');
  }

  private compileExternalProgram(jobInfo: JobInfo): void {
    PluginDriver.getInstance().initPlugins(jobInfo.buildConfig);
    let ets2pandaCmd = [
      '-',
      '--extension',
      'ats',
      '--arktsconfig',
      jobInfo.arktsConfigFile,
      ...LSP_OPTIONS
    ];
    let lspDriverHelper = new LspDriverHelper();
    let config = lspDriverHelper.createCfg(ets2pandaCmd, jobInfo.filePath);
    if (!fs.existsSync(jobInfo.filePath) || fs.statSync(jobInfo.filePath).isDirectory()) {
      logger.error('File content not found for path: ', jobInfo.filePath);
      return;
    }
    const source = fs.readFileSync(jobInfo.filePath, 'utf8').replace(/\r\n/g, '\n');
    let context = lspDriverHelper.createCtx(source, jobInfo.filePath, config, jobInfo.globalContextPtr, true, true);
    PluginDriver.getInstance().getPluginContext().setCodingFilePath(jobInfo.filePath);
    PluginDriver.getInstance().getPluginContext().setProjectConfig(config);
    PluginDriver.getInstance().getPluginContext().setContextPtr(context);
    lspDriverHelper.proceedToState(Es2pandaContextState.ES2PANDA_STATE_PARSED, context);
    PluginDriver.getInstance().runPluginHook(PluginHook.PARSED);
    lspDriverHelper.proceedToState(Es2pandaContextState.ES2PANDA_STATE_CHECKED, context);
    PluginDriver.getInstance().runPluginHook(PluginHook.CHECKED);
  }

  public addFileCache(filename: String): void {
    global.es2pandaPublic._AddFileCache(this.globalContextPtr!, filename);
    let jobInfo = {
      id: filename.valueOf(),
      filePath: filename.valueOf(),
      arktsConfigFile: Object.prototype.hasOwnProperty.call(this.moduleInfos, filename.valueOf())
        ? this.moduleInfos[filename.valueOf()].arktsConfigFile
        : this.defaultArkTsConfig,
      globalContextPtr: this.globalContextPtr!,
      buildConfig: Object.values(this.buildConfigs)[0],
      isValid: true
    };
    this.compileExternalProgram(jobInfo);
  }

  public removeFileCache(filename: String): void {
    global.es2pandaPublic._RemoveFileCache(this.globalContextPtr!, filename);
  }

  public updateFileCache(filename: String) {
    const queues: Job[] = [];
    const jobs: Record<string, Job> = {};
    this.collectCompileJobs(jobs, true);
    const dependantJobs = this.findJobDependants(jobs, filename.valueOf());
    this.initCompileQueues(jobs, queues, dependantJobs);
    this.dealWithJob(jobs, queues);
  }

  private findJobDependants(jobs: Record<string, Job>, filePath: string): Record<string, Job> {
    const targetJobs = this.findTargetJobs(jobs, filePath);
    const { visited, dependantJobs } = this.collectDependantJobs(jobs, targetJobs);

    return this.mergeJobs(targetJobs, dependantJobs);
  }

  private findTargetJobs(jobs: Record<string, Job>, filePath: string): Job[] {
    return Object.values(jobs).filter(
      (job) => job.fileList.includes(filePath) || (job.isInCycle && job.fileList.some((f) => f === filePath))
    );
  }

  private collectDependantJobs(
    jobs: Record<string, Job>,
    targetJobs: Job[]
  ): { visited: Set<string>; dependantJobs: Map<string, Job> } {
    const visited = new Set<string>();
    const dependantJobs = new Map<string, Job>();
    const queue: Job[] = [];

    targetJobs.forEach((job) => {
      if (!visited.has(job.id)) {
        visited.add(job.id);
        queue.push(job);
      }

      while (queue.length) {
        const current = queue.shift()!;
        this.processDependants(jobs, current, visited, queue, dependantJobs);
      }
    });

    return { visited, dependantJobs };
  }

  private processDependants(
    jobs: Record<string, Job>,
    current: Job,
    visited: Set<string>,
    queue: Job[],
    dependantJobs: Map<string, Job>
  ): void {
    current.dependants.forEach((dependantId) => {
      const dependantJob = jobs[dependantId];
      if (dependantJob && !visited.has(dependantId)) {
        visited.add(dependantId);
        queue.push(dependantJob);
        dependantJobs.set(dependantId, dependantJob);
      }
    });
  }

  private mergeJobs(targetJobs: Job[], dependantJobs: Map<string, Job>): Record<string, Job> {
    return [...targetJobs, ...dependantJobs.values()].reduce(
      (acc, job) => {
        acc[job.id] = job;
        return acc;
      },
      {} as Record<string, Job>
    );
  }

  private boolToInt(value: boolean): number {
    return value ? 1 : 0;
  }

  private createFormatCodeSettings(options?: FormatCodeSettingsOptions): KNativePointer {
    const settingsPtr = global.es2panda._createFormatCodeSettings();

    if (options) {
      const booleanSettings: Array<[keyof FormatCodeSettingsOptions,
        (ptr: KNativePointer, val: number) => void]> = [
          ['insertSpaceAfterCommaDelimiter',
            global.es2panda._setFormatCodeSettingsInsertSpaceAfterCommaDelimiter],
          ['insertSpaceAfterSemicolonInForStatements',
            global.es2panda._setFormatCodeSettingsInsertSpaceAfterSemicolonInForStatements],
          ['insertSpaceBeforeAndAfterBinaryOperators',
            global.es2panda._setFormatCodeSettingsInsertSpaceBeforeAndAfterBinaryOperators],
          ['insertSpaceAfterConstructor',
            global.es2panda._setFormatCodeSettingsInsertSpaceAfterConstructor],
          ['insertSpaceAfterKeywordsInControlFlowStatements',
            global.es2panda._setFormatCodeSettingsInsertSpaceAfterKeywordsInControlFlowStatements],
          ['insertSpaceAfterOpeningAndBeforeClosingNonemptyParenthesis',
            global.es2panda._setFormatCodeSettingsInsertSpaceAfterOpeningAndBeforeClosingNonemptyParenthesis],
          ['insertSpaceAfterOpeningAndBeforeClosingNonemptyBrackets',
            global.es2panda._setFormatCodeSettingsInsertSpaceAfterOpeningAndBeforeClosingNonemptyBrackets],
          ['insertSpaceAfterOpeningAndBeforeClosingNonemptyBraces',
            global.es2panda._setFormatCodeSettingsInsertSpaceAfterOpeningAndBeforeClosingNonemptyBraces],
          ['insertSpaceAfterOpeningAndBeforeClosingEmptyBraces',
            global.es2panda._setFormatCodeSettingsInsertSpaceAfterOpeningAndBeforeClosingEmptyBraces],
          ['insertSpaceAfterTypeAssertion',
            global.es2panda._setFormatCodeSettingsInsertSpaceAfterTypeAssertion],
          ['insertSpaceBeforeFunctionParenthesis',
            global.es2panda._setFormatCodeSettingsInsertSpaceBeforeFunctionParenthesis],
          ['placeOpenBraceOnNewLineForFunctions',
            global.es2panda._setFormatCodeSettingsPlaceOpenBraceOnNewLineForFunctions],
          ['placeOpenBraceOnNewLineForControlBlocks',
            global.es2panda._setFormatCodeSettingsPlaceOpenBraceOnNewLineForControlBlocks],
          ['insertSpaceBeforeTypeAnnotation',
            global.es2panda._setFormatCodeSettingsInsertSpaceBeforeTypeAnnotation],
          ['convertTabsToSpaces',
            global.es2panda._setFormatCodeSettingsConvertTabsToSpaces],
          ['trimTrailingWhitespace',
            global.es2panda._setFormatCodeSettingsTrimTrailingWhitespace],
          ['indentMultiLineObjectLiteralBeginningOnBlankLine',
            global.es2panda._setFormatCodeSettingsIndentMultiLineObjectLiteralBeginningOnBlankLine]
        ];

      for (const [key, setter] of booleanSettings) {
        const value = options[key];
        if (value !== undefined) {
          setter.call(global.es2panda, settingsPtr, this.boolToInt(value as boolean));
        }
      }

      const numberSettings: Array<[keyof FormatCodeSettingsOptions,
        (ptr: KNativePointer, val: number) => void]> = [
          ['indentSize', global.es2panda._setFormatCodeSettingsIndentSize],
          ['tabSize', global.es2panda._setFormatCodeSettingsTabSize],
          ['baseIndentSize', global.es2panda._setFormatCodeSettingsBaseIndentSize],
          ['indentStyle', global.es2panda._setFormatCodeSettingsIndentStyle],
          ['semicolons', global.es2panda._setFormatCodeSettingsSemicolons]
        ];

      for (const [key, setter] of numberSettings) {
        const value = options[key];
        if (value !== undefined) {
          setter.call(global.es2panda, settingsPtr, value as number);
        }
      }

      if (options.newLineCharacter !== undefined) {
        global.es2panda._setFormatCodeSettingsNewLineCharacter(settingsPtr, options.newLineCharacter);
      }
    }

    return settingsPtr;
  }

  getFormattingEditsForDocument(
    filename: String,
    options?: FormatCodeSettingsOptions
  ): TextChange[] | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getFormattingEditsForDocument', this.perfMetricLogFilePath) : undefined;
    const settingsPtr = this.createFormatCodeSettings(options);

    try {
      return this.withFileCacheForQuery(filename, (fileCache) => {
        try {
          const result = new LspFormattingTextChanges(global.es2panda._getFormattingEditsForDocument(fileCache.fileContext, settingsPtr));
          PluginDriver.getInstance().runPluginHook(PluginHook.CLEAN);
          const changes = result.textChanges;
          result.dispose();
          return changes;
        } catch (error) {
          logger.error('failed to getFormattingEditsForDocument by fileCache', error);
          return undefined;
        }
      });
    } finally {
      global.es2panda._destroyFormatCodeSettings(settingsPtr);
      perfScope?.end();
    }
  }

  getFormattingEditsForRange(
    filename: String,
    start: number,
    length: number,
    options?: FormatCodeSettingsOptions
  ): TextChange[] | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getFormattingEditsForRange', this.perfMetricLogFilePath) : undefined;
    const settingsPtr = this.createFormatCodeSettings(options);

    try {
      return this.withFileCacheForQuery(filename, (fileCache) => {
        try {
          const result = new LspFormattingTextChanges(global.es2panda._getFormattingEditsForRange(fileCache.fileContext, settingsPtr, start, length));
          PluginDriver.getInstance().runPluginHook(PluginHook.CLEAN);
          const changes = result.textChanges;
          result.dispose();
          return changes;
        } catch (error) {
          logger.error('failed to getFormattingEditsForRange by fileCache', error);
          return undefined;
        }
      });
    } finally {
      global.es2panda._destroyFormatCodeSettings(settingsPtr);
      perfScope?.end();
    }
  }

  getFormattingEditsAfterKeystroke(
    filename: String,
    position: number,
    key: string,
    options?: FormatCodeSettingsOptions
  ): TextChange[] | undefined {
    const perfScope = this.enablePerfMetric ? new PerfMetricScope('getFormattingEditsAfterKeystroke', this.perfMetricLogFilePath) : undefined;
    if (!key || key.length === 0) {
      return;
    }
    const settingsPtr = this.createFormatCodeSettings(options);
    const keyCode = key.charCodeAt(0);

    try {
      return this.withFileCacheForQuery(filename, (fileCache) => {
        try {
          const result = new LspFormattingTextChanges(
            global.es2panda._getFormattingEditsAfterKeystroke(fileCache.fileContext, settingsPtr, position, 0, keyCode)
          );
          PluginDriver.getInstance().runPluginHook(PluginHook.CLEAN);
          const changes = result.textChanges;
          result.dispose();
          return changes;
        } catch (error) {
          logger.error('failed to getFormattingEditsAfterKeystroke by fileCache', error);
          return undefined;
        }
      });
    } finally {
      global.es2panda._destroyFormatCodeSettings(settingsPtr);
      perfScope?.end();
    }
  }

  private disposeCachedContexts(): void {
    const contexts = new Set<KNativePointer>();
    const configs = new Map<KNativePointer, Config>();
    this.filesMap.forEach((fileCache) => {
      contexts.add(fileCache.fileContext);
      configs.set(fileCache.fileConfig.peer, fileCache.fileConfig);
    });
    this.clearActiveContextState();

    try {
      if (contexts.size > 0) {
        PluginDriver.getInstance().runPluginHook(PluginHook.CLEAN);
      }
    } finally {
      contexts.forEach((context) => this.lspDriverHelper.destroyContext(context));
      configs.forEach((config) => this.lspDriverHelper.destroyConfig(config));
    }
  }

  private disposeGlobalContext(): void {
    if (this.globalLspDriverHelper === undefined) {
      return;
    }
    if (this.globalContextPtr !== undefined) {
      this.globalLspDriverHelper.destroyGlobalContext(this.globalContextPtr);
    }
    if (this.globalConfig !== undefined) {
      this.globalLspDriverHelper.destroyConfig(this.globalConfig);
    }
    this.globalLspDriverHelper.memFinalize();
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.nodeInfoOriginMemo.clear();
    this.clearIdleRecycleTimer();
    this.cancelPendingDeclIndex();
    this.inMemoryFileContents.clear();

    this.disposeCachedContexts();
    this.disposeGlobalContext();
  }
}

function createHash(str: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(str);
  return hash.digest('hex');
}
// Use AST cache end
