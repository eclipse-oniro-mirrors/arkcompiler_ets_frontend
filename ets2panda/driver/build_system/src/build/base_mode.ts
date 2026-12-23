/*
 * Copyright (c) 2025-2026 Huawei Device Co., Ltd.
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

import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs';
import * as child_process from 'child_process';

import { Ets2panda } from '../util/ets2panda'
import {
    ARKTSCONFIG_JSON_FILE,
    LANGUAGE_VERSION,
    LINKER_INPUT_FILE,
    MERGED_ABC_FILE,
    CONTEXT_DATA_STORAGE_BUNDLE,
    DYNAMIC_ABC_FILE,
    DECL_ETS_SUFFIX,
    DECL_ATS_SUFFIX,
    MERGED_INTERMEDIATE_FILE,
    DEFAULT_WORKER_NUMS,
    DECL_FILE_MAP_NAME,
    ETSCACHE_SUFFIX,
    DEP_ANALYZER_DIR,
    DEP_ANALYZER_OUTPUT_FILE,
    ENABLE_DECL_FILE_CACHE,
    RELOAD_INTERMEDIATE_DIR,
    LEGACY_OHMURL_MAP_MAX_SDK_VERSION
} from '../pre_define';
import {
    ensurePathExists,
    isMac,
    checkDependencyModuleInfoCorrectness,
    buildDeclgenOutputPath,
    traverseDirAndFindFilesWithRegExp,
    toUnixPath,
    isSubPathOf
} from '../util/utils';
import {
    Logger,
    LogDataFactory,
} from '../logger';
import { ErrorCode, DriverError, DriverErrorList } from '../util/error';
import {
    BuildConfig,
    BUILD_TYPE,
    DependencyModuleConfig,
    DependencyItem,
    InteropDynamicEntries,
    ModuleInfo,
    ProcessCompileTask,
    ProcessDeclgenV1Task,
    CompileJobInfo,
    CompileJobType,
    DeclgenV1JobInfo,
    ES2PANDA_MODE,
    OHOS_MODULE_TYPE,
    isHarOrHsp,
    DeclFileInfo,
    JobContentType,
    FileInfo,
    COMPILE_MODE
} from '../types';
import {
    ArkTSConfigGenerator,
    ArkTSConfig
} from './generate_arktsconfig';
import {
    BS_PERF_DIR,
    StatisticsRecorder,
} from '../util/statsRecorder';
import {
    handleCompileProcessWorkerExit,
    handleDeclgenWorkerExit
} from '../util/worker_exit_handler';
import {
    DriverProcessFactory,
    TaskManager,
} from '../util/TaskManager';
import { Graph, GraphNode } from '../util/graph';
import { genObfuscationConfig } from '../obfuscation/obfuscation_config';
import { DepAnalyzer } from '../dep_analyzer/dep_analyzer';
import { IncreDepAnalyzer } from '../dep_analyzer/incre_dep_analyzer';
import { FullDepAnalyzer } from '../dep_analyzer/full_dep_analyzer';
import { MockConfigGenerator } from './generate_mockconfig';
import { resolveInteropConfig, resolveProjectionInteropConfig, DEFAULT_INTEROP_BUILD_OPTION, UserError } from '../interop-config';
import type { InteropTarget, InteropFileEntry, ResolvedInteropConfig, ModuleTable, InteropConfigModuleInfo, MainModuleInfo } from '../interop-config';

enum BuildSystemEvent {
    COLLECT_MODULES = 'Collect module infos',
    GEN_CONFIGS = 'Generate arktsconfigs for modules',
    PROCESS_ENTRY_FILES = 'Process entry files',
    BACKWARD_COMPAT = 'Backward compatibility stuff',
    DEPENDENCY_ANALYZER = 'Dependency analyzer',
    RUN_SIMULTANEOUS = 'Run simultaneous',
    RUN_PARALLEL = 'Run parallel',
    RUN_SEQUENTIAL = 'Run sequential',
    RUN_LINKER = 'Run linker',
    DECLGEN_V1_SEQUENTIAL = 'Generate v1 declaration files (sequential)',
    DECLGEN_V1_PARALLEL = 'Generate v1 declaration files (parallel)',
    GEN_OBFUSCATION_CONFIG = 'Generate obfuscation config',
}

function formEvent(event: BuildSystemEvent): string {
    return event;
}

export abstract class BaseMode {
    private buildConfig: BuildConfig;
    private entryFiles: Set<string>;
    private fileToModule: Map<string, ModuleInfo>;
    private moduleInfos: Map<string, ModuleInfo>;
    private abcFiles: Set<string>;
    private interopConfig: ResolvedInteropConfig = {
        buildOption: DEFAULT_INTEROP_BUILD_OPTION,
        targets: new Map<string, InteropTarget>()
    };
    protected mergedAbcFile: string;
    protected logger: Logger;
    protected readonly statsRecorder: StatisticsRecorder;
    protected readonly arktsConfigGenerator: ArkTSConfigGenerator;
    public declFileMap: Map<string, DeclFileInfo> = new Map<string, DeclFileInfo>();
    public isMockEnabled: boolean = false;
    private mockConfigGenerator?: MockConfigGenerator;
    private warnedMissingDependencies: Set<string> = new Set<string>();

    constructor(buildConfig: BuildConfig) {
        this.buildConfig = buildConfig;
        this.entryFiles = new Set<string>(buildConfig.compileFiles);
        this.fileToModule = new Map<string, ModuleInfo>();
        this.moduleInfos = new Map<string, ModuleInfo>();
        this.mergedAbcFile = path.resolve(this.outputDir, MERGED_ABC_FILE);
        this.logger = Logger.getInstance();
        this.abcFiles = new Set<string>();
        this.arktsConfigGenerator = new ArkTSConfigGenerator(buildConfig);

        this.statsRecorder = new StatisticsRecorder(path.resolve(this.cacheDir, BS_PERF_DIR),
                                                    `Build System`);

        this.processBuildConfig();
        this.statsRecorder.record(formEvent(BuildSystemEvent.BACKWARD_COMPAT));
        this.backwardCompatibilityWorkaroundStub()
    }

    public loadDeclFileMap(): void {
        const declMapFile = path.join(this.cacheDir, DECL_FILE_MAP_NAME);
        if (!fs.existsSync(declMapFile)) {
            return;
        }
        try {
            const content = fs.readFileSync(declMapFile, 'utf-8');
            const data: Record<string, DeclFileInfo> = JSON.parse(content);

            for (const [key, value] of Object.entries(data)) {
                this.declFileMap.set(key, value);
            }
        } catch (error) {
            const logData = LogDataFactory.newInstance(
                 ErrorCode.BUILDSYSTEM_ERRORS_OCCURRED,
                 `Failed to load decl file map from ${declMapFile}.`,
                 error instanceof Error ? error.message : String(error)
             );
            this.logger.printError(logData);
        }
    }

    private needsRegeneration(sourceFilePath: string): boolean {
        const sourceStat = fs.statSync(sourceFilePath);
        const currentModified = sourceStat.mtimeMs;
        const fileInfo = this.declFileMap.get(sourceFilePath);
        if (!fileInfo || fileInfo.sourceFileLastModified === null) {
            return true;
        }
        return currentModified > fileInfo.sourceFileLastModified;
    }

    public async saveDeclFileMap(): Promise<void> {
        const declMapFile = path.join(this.cacheDir, DECL_FILE_MAP_NAME);
        const data: Record<string, DeclFileInfo> = {};
        this.declFileMap.forEach((value, key) => {
            data[key] = value;
        });
        try {
            await fs.promises.mkdir(path.dirname(declMapFile), { recursive: true });
            await fs.promises.writeFile(declMapFile, JSON.stringify(data, null, 2));
        } catch (error) {
            this.logger.printError(LogDataFactory.newInstance(
                ErrorCode.BUILDSYSTEM_ERRORS_OCCURRED,
                `Failed to save decl file map to disk.`,
                error instanceof Error ? error.message : String(error)
            ));
            throw error;
        }
    }

    public async needsBackup(
        file: string
    ): Promise<{ needsDeclBackup: boolean; needsGlueCodeBackup: boolean }> {
        const moduleInfo = this.fileToModule.get(file);
        if (!moduleInfo) {
            return { needsDeclBackup: false, needsGlueCodeBackup: false };
        }
        const { declEtsOutputPath, glueCodeOutputPath } = buildDeclgenOutputPath(file, moduleInfo, this.cacheDir);
        let needsDeclBackup = false;
        let needsGlueCodeBackup = false;
        const declInfo = this.declFileMap.get(file);

        const isFileExists = async (path: string): Promise<boolean> => {
            try {
                const stat = await fs.promises.stat(path);
                return stat.isFile();
            } catch {
                return false;
            }
        };
        const [declFileExists, glueCodeExists] = await Promise.all([
            isFileExists(declEtsOutputPath),
            glueCodeOutputPath ? isFileExists(glueCodeOutputPath) : false,
        ]);

        if (declFileExists && declInfo?.declLastModified != null) {
            const declStat = await fs.promises.stat(declEtsOutputPath);
            needsDeclBackup = declStat.mtimeMs > declInfo.declLastModified;
        }

        if (glueCodeExists && glueCodeOutputPath && declInfo?.glueCodeLastModified != null) {
            const glueStat = await fs.promises.stat(glueCodeOutputPath);
            needsGlueCodeBackup = glueStat.mtimeMs > declInfo.glueCodeLastModified;
        }

        return { needsDeclBackup, needsGlueCodeBackup };
    }

    public async backupFiles(
        file: string,
        needsDecl: boolean,
        needsGlue: boolean
    ): Promise<void> {
        const moduleInfo = this.fileToModule.get(file);
        if (!moduleInfo) {
            return;
        }
        const { declEtsOutputPath, glueCodeOutputPath } = buildDeclgenOutputPath(file, moduleInfo, this.cacheDir);

        const doCopy = async (filePath: string, type: string): Promise<void> => {
            if (!fs.existsSync(filePath)) {
                return;
            }
            const backupPath = `${filePath}.backup`;
            try {
                await fs.promises.copyFile(filePath, backupPath);
                this.logger.printDebug(`Backup completed for ${type}: ${backupPath}`);
            } catch (error) {
                const logData = LogDataFactory.newInstance(
                    ErrorCode.BUILDSYSTEM_ERRORS_OCCURRED,
                    `Critical: Failed to backup ${type} at ${filePath}.`,
                    error instanceof Error ? error.message : String(error)
                );
                this.logger.printError(logData);
                throw error;
            }
        };

        const backups = [];
        if (needsDecl) {
            backups.push(doCopy(declEtsOutputPath, 'declaration file'));
        }
        if (needsGlue && glueCodeOutputPath) {
            backups.push(doCopy(glueCodeOutputPath, 'glue code file'));
        }
        await Promise.all(backups);
    }

    public async updateDeclFileMapAsync(
        file: string
    ): Promise<void> {
        const moduleInfo = this.fileToModule.get(file);
        if (!moduleInfo) {
            return;
        }
        const { declEtsOutputPath, glueCodeOutputPath } = buildDeclgenOutputPath(file, moduleInfo, this.cacheDir);

        const [sourceFileStat, declStat, glueCodeStat] = await Promise.all([
            fs.promises.stat(file), fs.promises.stat(declEtsOutputPath).catch(() => null),
            glueCodeOutputPath ? fs.promises.stat(glueCodeOutputPath).catch(() => null) : null,
        ]);

        if (declStat) {
            this.declFileMap.set(file, {
                delFilePath: declEtsOutputPath,
                declLastModified: declStat?.mtimeMs ?? null,
                glueCodeFilePath: glueCodeOutputPath,
                glueCodeLastModified: glueCodeStat?.mtimeMs ?? null,
                sourceFilePath: file,
                sourceFileLastModified: sourceFileStat.mtimeMs ?? null,
            });
            this.logger.printDebug(`Updated decl file map for: ${file}`);
        } else {
            const detail = `Expected output missing: ${declEtsOutputPath}`;
            const logData = LogDataFactory.newInstance(
                ErrorCode.BUILDSYSTEM_ERRORS_OCCURRED,
                `Build integrity error for ${file}`,
                detail
            );
            this.logger.printError(logData);
            throw new Error(detail);
        }
    }

    private async backupFileIfNeeded(file: string): Promise<void> {
        const { needsDeclBackup, needsGlueCodeBackup } = await this.needsBackup(file);
        if (needsDeclBackup || needsGlueCodeBackup) {
            await this.backupFiles(file, needsDeclBackup, needsGlueCodeBackup);
        }
    }

    private async backupDeclgenFiles(declgenJobs: DeclgenV1JobInfo[]): Promise<void> {
        const tasks: Array<Promise<void>> = [];
        for (const declgenJob of declgenJobs) {
            const contentFiles: FileInfo[] = declgenJob.contentType === JobContentType.FILE
                ? [declgenJob.content as FileInfo]
                : declgenJob.content as FileInfo[];
            for (const fileInfo of contentFiles) {
                tasks.push(this.backupFileIfNeeded(fileInfo.input));
            }
        }
        await Promise.all(tasks);
    }

    private async updateDeclFileMapForJobs(declgenJobs: DeclgenV1JobInfo[]): Promise<void> {
        const tasks: Array<Promise<void>> = [];
        for (const declgenJob of declgenJobs) {
            const contentFiles: FileInfo[] = declgenJob.contentType === JobContentType.FILE
                ? [declgenJob.content as FileInfo]
                : declgenJob.content as FileInfo[];
            for (const fileInfo of contentFiles) {
                tasks.push(this.updateDeclFileMapAsync(fileInfo.input));
            }
        }
        await Promise.all(tasks);
    }

    private buildJobFileToModuleMap(contentFiles: FileInfo[]): Record<string, ModuleInfo> {
        const jobFileToModuleMap: Record<string, ModuleInfo> = {};
        for (const fileInfo of contentFiles) {
            const fileModule = this.fileToModule.get(fileInfo.input);
            if (fileModule) {
                jobFileToModuleMap[fileInfo.input] = fileModule;
            }
        }
        return jobFileToModuleMap;
    }

    private nodeNeedsRegeneration(node: GraphNode<CompileJobInfo>): boolean {
        const checkImpl = (file: string) => {
            if (this.needsRegeneration(file)) {
                return true;
            }
            return false;
        }

        if (node.data.contentType === JobContentType.FILE) {
            return checkImpl((node.data.content as FileInfo).input);
        }

        for (const fi of (node.data.content as FileInfo[])) {
            if (checkImpl(fi.input)) {
                return true;
            }
        }
        return false;
    }

    private filterFilesNeedRegeneration(jobInfo: CompileJobInfo): FileInfo[] {
        const contentFiles: FileInfo[] = jobInfo.contentType === JobContentType.FILE
            ? [jobInfo.content as FileInfo]
            : jobInfo.content as FileInfo[];

        const filesNeedRegen: FileInfo[] = [];
        for (const file of contentFiles) {
            if (this.needsRegeneration(file.input)) {
                filesNeedRegen.push(file);
            }
        }
        return filesNeedRegen;
    }

    public get abcLinkerPath(): string | undefined {
        return this.buildConfig.abcLinkerPath
    }

    public get hasMainModule(): boolean {
        return this.buildConfig.hasMainModule
    }

    public get useEmptyPackage(): boolean {
        return this.buildConfig.useEmptyPackage ?? false
    }

    public get frameworkMode(): boolean {
        return this.buildConfig.frameworkMode ?? false
    }

    public get genDeclAnnotations(): boolean {
        return this.buildConfig.genDeclAnnotations ?? true
    }

    public get skipDeclCheck(): boolean {
        return this.buildConfig.skipDeclCheck ?? true;
    }

    public get es2pandaMode(): ES2PANDA_MODE {
        return this.buildConfig.es2pandaMode
    }

    public get dumpDependencyGraph(): boolean | undefined {
        return this.buildConfig.dumpDependencyGraph
    }

    public get entryFile(): string {
        return this.buildConfig.entryFile;
    }

    public get mainPackageName(): string {
        return this.buildConfig.packageName;
    }

    public get mainModuleRootPath(): string {
        return this.buildConfig.moduleRootPath;
    }

    public get mainModuleType(): string {
        return this.buildConfig.moduleType;
    }

    public get outputDir(): string {
        return this.buildConfig.loaderOutPath;
    }

    public get cacheDir(): string {
        return this.buildConfig.cachePath;
    }

    public get isReloadMode(): boolean {
        // a full-build reload (first invocation) must run the whole processBuildConfig
        // to lay down the cache that later reloads reuse
        return (this.buildConfig.buildType === BUILD_TYPE.HOT_RELOAD ||
            this.buildConfig.buildType === BUILD_TYPE.COLD_RELOAD) &&
            this.buildConfig.reload?.isFullBuild !== true;
    }

    public get isFullBuildReload(): boolean {
        return this.buildConfig.reload?.isFullBuild === true;
    }

    public get reloadOutPath(): string {
        return this.buildConfig.reload!.patchAbcPath!;
    }

    // reload intermediates (intermediate abc, linker input, symbol table) live under
    // the cache dir; only the arklink result is emitted into reloadOutPath
    public get reloadIntermediateDir(): string {
        return path.resolve(this.cacheDir, RELOAD_INTERMEDIATE_DIR);
    }

    public get dependencyModuleList(): DependencyModuleConfig[] {
        return this.buildConfig.dependencyModuleList;
    }

    public get enableDeclgenEts2Ts(): boolean {
        return this.buildConfig.enableDeclgenEts2Ts;
    }

    private get isHybridMainModule(): boolean {
        //only check for main module
        const isEntryFeatureOrHsp = this.mainModuleType === OHOS_MODULE_TYPE.ENTRY ||
            this.mainModuleType === OHOS_MODULE_TYPE.FEATURE ||
            this.mainModuleType === OHOS_MODULE_TYPE.SHARED;
        if (!isEntryFeatureOrHsp) {
            return false;
        }
        // Check if main module or any of its dependencies is hybrid or dynamic
        for (const moduleInfo of this.moduleInfos.values()) {
            if (moduleInfo.language === LANGUAGE_VERSION.ARKTS_HYBRID ||
                moduleInfo.language === LANGUAGE_VERSION.ARKTS_1_1) {
                return true;
            }
        }
        return false;
    }

    private get useSingleOhmUrlMap(): boolean {
        // hsp main module, or API version newer than 26.0.0: generate a single
        // dependency ohmurl map file
        return this.mainModuleType === OHOS_MODULE_TYPE.SHARED ||
            this.isNewerThanLegacyOhmUrlMapVersion;
    }

    private get isNewerThanLegacyOhmUrlMapVersion(): boolean {
        const major = this.buildConfig.compatibleSdkVersion;
        if (major !== LEGACY_OHMURL_MAP_MAX_SDK_VERSION) {
            return major > LEGACY_OHMURL_MAP_MAX_SDK_VERSION;
        }
        // 26.x.y with a non-zero minor/patch is newer than 26.0.0
        return this.buildConfig.minMinorAPIVersion !== 0 || this.buildConfig.minPatchAPIVersion !== 0;
    }

    public get isBuildConfigModified(): boolean | undefined {
        return this.buildConfig.isBuildConfigModified;
    }

    public set isBuildConfigModified(modified: boolean) {
        this.buildConfig.isBuildConfigModified = modified;
    }

    public get byteCodeHar(): boolean | undefined {
        return this.buildConfig.byteCodeHar;
    }

    public get mainSourceRoots(): string[] {
        return this.buildConfig.sourceRoots;
    }

    public get declgenV1OutPath(): string | undefined {
        return this.buildConfig.declgenV1OutPath;
    }

    public get declgenV2OutPath(): string | undefined {
        return this.buildConfig.declgenV2OutPath;
    }

    public get declgenBridgeCodePath(): string | undefined {
        return this.buildConfig.declgenBridgeCodePath;
    }

    // Static counterpart of the dynamic pipeline's cleanEtsForTgz: the decl output
    // directory (etsFortgz) is wiped before the build graph is constructed, so
    // declarations of renamed or deleted sources never linger. The wipe must run
    // in the orchestrating process BEFORE getGraph(): checkClusterFilesChanged
    // then sees every decl as outdated and schedules a DECL job for every source,
    // i.e. declarations are fully regenerated. Never place this in Ets2panda or a
    // worker: instances are created per task in parallel worker processes.
    private clearDeclOutputDir(): void {
        const declOutDir: string | undefined = this.buildConfig.declgenV2OutPath;
        if (!declOutDir || !ENABLE_DECL_FILE_CACHE || !isHarOrHsp(this.buildConfig.moduleType)) {
            return;
        }
        fs.rmSync(declOutDir, { recursive: true, force: true });
    }

    public get enableDebugOutput(): boolean | undefined {
        return this.buildConfig.enableDebugOutput;
    }

    private getDepAnalyzer(): DepAnalyzer {
        const outputFile: string = path.join(this.buildConfig.cachePath, DEP_ANALYZER_DIR, DEP_ANALYZER_OUTPUT_FILE);
        const incre: boolean = fs.existsSync(outputFile);
        return incre ? new IncreDepAnalyzer(this.buildConfig, this.arktsConfigGenerator) :
                       new FullDepAnalyzer(this.buildConfig, this.arktsConfigGenerator);
    }

    private compile(id: string, job: CompileJobInfo, incremental: boolean = true): boolean {
        const ets2panda = Ets2panda.getInstance();
        let errOccurred = false;
        ets2panda.initalize();
        try {
            ets2panda.compile(id, job, incremental)
        } catch (error) {
            if (error instanceof DriverError) {
                // Report the error
                this.logger.printError(error.logData);
                errOccurred = true;
            } else if (error instanceof DriverErrorList) {
                error.errors.forEach((err: DriverError) => {
                    this.logger.printError(err.logData);
                });
                errOccurred = true;
            } else {
                // Propagate the error further
                throw error;
            }

        } finally {
            ets2panda.finalize()
        }

        return !errOccurred;
    }

    public async run(): Promise<void> {
        this.clearDeclOutputDir();
        this.statsRecorder.record(formEvent(BuildSystemEvent.DEPENDENCY_ANALYZER), true);
        const depAnalyzer = this.getDepAnalyzer();
        const allOutputs: string[] = [];
        const buildGraph = depAnalyzer.getGraph(this.entryFiles, this.fileToModule, this.moduleInfos, allOutputs);
        if (!buildGraph.hasNodes()) {
            this.logger.printWarn('Nothing to compile. Exiting...')
            return;
        }

        if (this.enableDebugOutput) {
            for (const node of buildGraph.nodes) {
                this.logger.printDebug(`DepGraph node: ${node.id}: ${JSON.stringify(node.data, null, 1)}`);
            }
        }

        this.statsRecorder.record(formEvent(BuildSystemEvent.RUN_SEQUENTIAL));

        // Just to init
        Ets2panda.getInstance(this.buildConfig)

        let success: boolean = true;
        const tasks: { id: string, job: CompileJobInfo }[] = Graph.topologicalSort(buildGraph)
            .map((nodeId) => {
                return buildGraph.getNodeById(nodeId);
            })
            .map((node) => {
                return { id: node.id, job: node.data };
            })

        while (tasks.length > 0) {
            const task = tasks.shift()!;
            const job = task.job;
            const id = task.id;
            if (job.contentType === JobContentType.CLUSTER) {
                // Compile cluster simultaneously
                this.logger.printDebug('Compiling cluster....')
                this.logger.printDebug(`${(job.content as FileInfo[]).map((fi: FileInfo) => fi.input)}`)
            } else {
                this.logger.printDebug('Compiling file....')
                this.logger.printDebug(`${(job.content as FileInfo).input}`)
            }
            const res: boolean = this.compile(id, job)
            success = res && success;
        }

        Ets2panda.destroyInstance();

        if (!success) {
            throw new DriverError(
                LogDataFactory.newInstance(
                    ErrorCode.BUILDSYSTEM_ERRORS_OCCURRED,
                    'One or more errors occured.'
                )
            );
        }

        this.statsRecorder.record(formEvent(BuildSystemEvent.RUN_LINKER), true);
        this.mergeAbcFiles(allOutputs);
    }

    private collectAbcFileFromByteCodeHar(): void {
        // the abc of the dependent bytecode har needs to be included when compiling hsp/hap
        // but it's not required when compiling har
        if (this.buildConfig.moduleType === OHOS_MODULE_TYPE.HAR) {
            return;
        }
        for (const [packageName, moduleInfo] of this.moduleInfos) {
            if (!(moduleInfo.moduleType === OHOS_MODULE_TYPE.HAR && moduleInfo.byteCodeHar)) {
                continue;
            }
            if (moduleInfo.language === LANGUAGE_VERSION.ARKTS_1_1) {
                continue;
            }
            if (!moduleInfo.abcPath) {
                const logData = LogDataFactory.newInstance(ErrorCode.BUILDSYSTEM_ABC_FILE_MISSING_IN_BCHAR, `abc file not found in bytecode har ${packageName}. `);
                this.logger.printError(logData);
                continue;
            }
            if (!fs.existsSync(moduleInfo.abcPath)) {
                const logData = LogDataFactory.newInstance(ErrorCode.BUILDSYSTEM_ABC_FILE_NOT_EXIST_IN_BCHAR, `${moduleInfo.abcPath} does not exist. `);
                this.logger.printErrorAndExit(logData);
            }
            this.abcFiles.add(moduleInfo.abcPath);
        }
    }

    private mergeAbcFiles(outPuts: string[] = []): void {
        this.collectAbcFileFromByteCodeHar();
        const allFiles: string[] = outPuts.concat(Array.from(this.abcFiles));
        this.runAbcLinker(allFiles, this.mergedAbcFile, this.cacheDir, true);
    }

    // reload mode: link only the reload intermediate abc, emitting the final merged
    // abc into reloadOutPath while keeping every intermediate (linker input included)
    // in the reload intermediate dir; bytecode-har abc files are not collected and
    // --strip-unused is omitted: the patch abc must keep symbols still referenced
    // by the unchanged part of the application
    private mergeAbcFilesForReload(intermediateFile: string): void {
        // arklink does not create the output dir itself (fopen semantics)
        ensurePathExists(path.join(this.reloadOutPath, MERGED_ABC_FILE));
        this.runAbcLinker(
            [intermediateFile],
            path.resolve(this.reloadOutPath, MERGED_ABC_FILE),
            this.reloadIntermediateDir,
            false
        );
    }

    // shared linker invocation: writes the linker input file and runs ark_link
    // (all params required, no defaults)
    private runAbcLinker(allFiles: string[], mergedFile: string, workDir: string, stripUnused: boolean): void {
        if (allFiles.length === 0) {
            // if a dynamic har rely on a static bytecode har, there will be no output files to link
            return;
        }
        const linkerInputFile: string = path.join(workDir, LINKER_INPUT_FILE);
        ensurePathExists(linkerInputFile);
        fs.writeFileSync(linkerInputFile, allFiles.join(os.EOL));

        const abcLinkerCmd: string[] = ['"' + this.abcLinkerPath + '"'];
        if (stripUnused) {
            abcLinkerCmd.push('--strip-unused');
        }
        abcLinkerCmd.push('--output');
        abcLinkerCmd.push('"' + mergedFile + '"');
        abcLinkerCmd.push('--');
        abcLinkerCmd.push('@' + '"' + linkerInputFile + '"');

        let abcLinkerCmdStr: string = abcLinkerCmd.join(' ');
        if (isMac()) {
            const loadLibrary = 'DYLD_LIBRARY_PATH=' + '"' + process.env.DYLD_LIBRARY_PATH + '"';
            abcLinkerCmdStr = loadLibrary + ' ' + abcLinkerCmdStr;
        }
        this.logger.printDebug(abcLinkerCmdStr);
        ensurePathExists(mergedFile);
        try {
            child_process.execSync(abcLinkerCmdStr).toString();
        } catch (error) {
            if (error instanceof Error) {
                const logData =
                    LogDataFactory.newInstance(
                        ErrorCode.BUILDSYSTEM_LINK_ABC_FAIL,
                        'Link abc files failed.',
                        error.message
                    );
                this.logger.printError(logData);
            }
        }
    }

    private resolvePackageName(packageName: string, originalPackageNameMap?: Map<string, string>): string {
        return originalPackageNameMap?.get(packageName) ?? packageName;
    }

    private getDependencyModules(moduleInfo: ModuleInfo): Map<string, ModuleInfo>[] {
        const dynamicDependencyModules: Map<string, ModuleInfo> = new Map<string, ModuleInfo>();
        const staticDependencyModules: Map<string, ModuleInfo> = new Map<string, ModuleInfo>();

        // NOTE: workaround
        // NOTE: to be refactored
        this.processDependencyModule(moduleInfo.packageName, moduleInfo, dynamicDependencyModules, staticDependencyModules)

        if (moduleInfo.dependencies) {
            moduleInfo.dependencies.forEach((packageName: string) => {
                let dependency: ModuleInfo | undefined = this.moduleInfos.get(packageName);
                if (!dependency) {
                    this.warnMissingDependency(packageName);
                    return;
                }
                this.processDependencyModule(packageName, dependency, dynamicDependencyModules, staticDependencyModules);
            });
        }
        return [dynamicDependencyModules, staticDependencyModules];
    }

    private warnMissingDependency(packageName: string): void {
        if (this.warnedMissingDependencies.has(packageName)) {
            return;
        }
        this.warnedMissingDependencies.add(packageName);
        this.logger.printWarn(
            `Dependency module "${packageName}" is missing from the module list (excluded or not provided), skip.`);
    }

    private processDependencyModule(
        packageName: string,
        module: ModuleInfo,
        dynamicDependencyModules: Map<string, ModuleInfo>,
        staticDependencyModules: Map<string, ModuleInfo>
    ): void {
        if (module.language === LANGUAGE_VERSION.ARKTS_1_2) {
            staticDependencyModules.set(packageName, module);
        } else if (module.language === LANGUAGE_VERSION.ARKTS_1_1) {
            dynamicDependencyModules.set(packageName, module);
        } else if (module.language === LANGUAGE_VERSION.ARKTS_HYBRID) {
            staticDependencyModules.set(packageName, module);
            dynamicDependencyModules.set(packageName, module);
        }
    }

    private processMockConfig(): void {
        if (this.buildConfig.isOhosTest || this.buildConfig.isLocalTest) {
            if (this.buildConfig.mockParams?.mockConfigPath &&
                fs.existsSync(this.buildConfig.mockParams.mockConfigPath)) {
                this.isMockEnabled = true;
                this.mockConfigGenerator = new MockConfigGenerator(
                    this.buildConfig, this.arktsConfigGenerator.systemApiPathSection);
                this.mockConfigGenerator.collectMockConfigInfo();
            }
        }
    }

    protected generateArkTSConfigForModules(): void {
        const dependenciesSets = new Map<string, Set<string>>;

        // Fill dependenciesSets and generate ArktsConfigs
        this.moduleInfos.forEach((moduleInfo: ModuleInfo) => {
            dependenciesSets.set(moduleInfo.packageName, new Set())
            moduleInfo.dependencies?.forEach((dependency: string) => {
                dependenciesSets.get(moduleInfo.packageName)!.add(dependency)
            });
            this.arktsConfigGenerator.generateArkTSConfigFile(moduleInfo, this.enableDeclgenEts2Ts);
        });

        // Merge ArktsConfigs
        // Start the recursive merge from the main module
        let arktsConfig = this.arktsConfigGenerator.getArktsConfigByPackageName(this.mainPackageName)!;
        arktsConfig.mergeArktsConfigByDependencies(dependenciesSets.get(this.mainPackageName)!, dependenciesSets!, this.arktsConfigGenerator);

        // Populate externalDeclPackages for each module after paths are merged
        this.moduleInfos.forEach((moduleInfo: ModuleInfo) => {
            const cfg = this.arktsConfigGenerator.getArktsConfigByPackageName(moduleInfo.packageName);
            if (cfg) {
                this.arktsConfigGenerator.addExternalDeclPackages(moduleInfo, cfg);
            }
        });

        // only add mock field in mainModule's arktsConfig
        if (this.isMockEnabled) {
            const mockConfigInfo = this.mockConfigGenerator!.getMockConfigInfo();
            arktsConfig.addMockConfig(mockConfigInfo);
        }
        
        dependenciesSets.forEach((_: Set<string>, module: string) => {
            let moduleInfo = this.moduleInfos.get(module)!;
            let arktsConfig = this.arktsConfigGenerator.getArktsConfigByPackageName(module)!;
            fs.writeFileSync(moduleInfo.arktsConfigFile, JSON.stringify(arktsConfig.object, null, 2))
        });

        this.generateDependencyOhmUrlMap(arktsConfig);
    }

    private resolveInteropConfigs(): void {
        try {
            const projectionInteropConfig = resolveProjectionInteropConfig(this.buildConfig.interopConfigPath);
            const hasModuleInteropConfig = [...this.moduleInfos.values()].some(
                (moduleInfo: ModuleInfo) => moduleInfo.interopConfigPath !== undefined
            );
            const targets = hasModuleInteropConfig
                ? resolveInteropConfig(this.buildInteropModuleTable(), {})
                : new Map<string, InteropTarget>();
            this.interopConfig = { buildOption: projectionInteropConfig.interopBuildOption, targets };
        } catch (error) {
            if (error instanceof UserError) {
                throw new DriverError(error.logData(ErrorCode.BUILDSYSTEM_INTEROP_CONFIG_RESOLVE_FAIL));
            }
            throw error;
        }
    }

    private buildInteropModuleTable(): ModuleTable {
        const byPackage = new Map<string, InteropConfigModuleInfo>();
        this.moduleInfos.forEach((moduleInfo: ModuleInfo) => {
            byPackage.set(moduleInfo.packageName, {
                packageName: moduleInfo.packageName,
                modulePath: moduleInfo.moduleRootPath,
                dependencies: moduleInfo.dependencies ?? [],
                interopConfigPath: moduleInfo.interopConfigPath
            });
        });
        const mainModuleInfo = this.moduleInfos.get(this.mainPackageName);
        const mainModule: MainModuleInfo = {
            packageName: this.mainPackageName,
            modulePath: mainModuleInfo?.moduleRootPath ?? this.buildConfig.moduleRootPath,
            dependencies: mainModuleInfo?.dependencies ?? [],
            interopConfigPath: mainModuleInfo?.interopConfigPath,
            projectRootPath: this.buildConfig.projectRootPath,
            cachePath: this.buildConfig.cachePath,
            outputRootPath: this.buildConfig.loaderOutPath
        };
        byPackage.set(mainModule.packageName, mainModule);
        return { modules: [...byPackage.values()], byPackage, mainModule };
    }

    private generateDependencyOhmUrlMap(arktsConfig: ArkTSConfig): void {
        // Only when: not declgen ets2ts mode, main module is hybrid (hap, feature or hsp)
        if (!this.enableDeclgenEts2Ts && this.isHybridMainModule) {
            const deps = arktsConfig.dependencies;
            const mainModuleInfo = this.moduleInfos.get(this.mainPackageName);
            const mainModuleName = mainModuleInfo?.moduleName ?? '';
            const lines: string[] = [
                "'use static'",
                "let map_ohmurl = new Map<string, string>();",
                "let map_abc = new Map<string, string>();",
                `map_abc.set("${CONTEXT_DATA_STORAGE_BUNDLE}${mainModuleName}/ets/${MERGED_ABC_FILE}", "${CONTEXT_DATA_STORAGE_BUNDLE}${mainModuleName}/ets/${DYNAMIC_ABC_FILE}");`
            ];
            const dynamicLines: string[] = [];
            // The project-level stripInteropMapping option decides whether the map only
            // contains the entries configured in module-level interop-config.json5;
            // dynamic/ SDK entries are never stripped.
            const interopEntries = this.interopConfig.buildOption.stripInteropMapping
                ? this.collectInteropDynamicEntries()
                : undefined;
            for (const [key, item] of Object.entries(deps)) {
                if (key.startsWith('dynamic/')) {
                    // SDK API entries (dynamic/...) are never filtered by interop-config.json5.
                    if (item.ohmUrl) {
                        dynamicLines.push(`map_ohmurl.set("${key.slice('dynamic/'.length)}", "${item.ohmUrl}");`);
                    }
                    continue;
                }
                if (item.ohmUrl && this.shouldIncludeInOhmUrlMap(item, interopEntries)) {
                    lines.push(`map_ohmurl.set("${key}", "${item.ohmUrl}");`);
                }
            }
            dynamicLines.unshift(...lines);
            if (this.useSingleOhmUrlMap) {
                // single map containing all entries:
                // module-name-prefixed for hsp, un-prefixed for entry/feature
                const depMapEtsPath = this.getSingleOhmUrlMapEtsPath();
                ensurePathExists(depMapEtsPath);
                fs.writeFileSync(depMapEtsPath, dynamicLines.join('\n') + '\n');
            } else {
                // API version 26.0.0 or older: legacy dual-file strategy,
                // the bundle-name-prefixed map only contains non-dynamic entries
                const depMapEtsPath = this.getBundleNamePrefixedOhmUrlMapEtsPath();
                ensurePathExists(depMapEtsPath);
                fs.writeFileSync(depMapEtsPath, lines.join('\n') + '\n');
                const dynamicDepMapEtsPath = this.getUnprefixedOhmUrlMapEtsPath();
                ensurePathExists(dynamicDepMapEtsPath);
                fs.writeFileSync(dynamicDepMapEtsPath, dynamicLines.join('\n') + '\n');
            }
        }
    }

    // <moduleName>_dependency_ohmurl_map.ets
    private getModuleNamePrefixedOhmUrlMapEtsPath(): string {
        const mainModuleName = this.moduleInfos.get(this.mainPackageName)?.moduleName ?? '';
        return path.join(this.buildConfig.cachePath, `${mainModuleName}_dependency_ohmurl_map.ets`);
    }

    // <bundleName>_dependency_ohmurl_map.ets
    private getBundleNamePrefixedOhmUrlMapEtsPath(): string {
        return path.join(this.buildConfig.cachePath, `${this.buildConfig.bundleName}_dependency_ohmurl_map.ets`);
    }

    // _dependency_ohmurl_map.ets
    private getUnprefixedOhmUrlMapEtsPath(): string {
        return path.join(this.buildConfig.cachePath, '_dependency_ohmurl_map.ets');
    }

    private getSingleOhmUrlMapEtsPath(): string {
        // hsp main module: module-name-prefixed map;
        // entry/feature with API version newer than 26.0.0: un-prefixed map
        return this.mainModuleType === OHOS_MODULE_TYPE.SHARED
            ? this.getModuleNamePrefixedOhmUrlMapEtsPath()
            : this.getUnprefixedOhmUrlMapEtsPath();
    }

    private collectInteropDynamicEntries(): InteropDynamicEntries {
        const dynamicFiles = new Set<string>();
        const packageRoots: string[] = [];
        this.interopConfig.targets.forEach((target: InteropTarget) => {
            if (target.kind === 'items') {
                target.dynamicFiles.forEach((file: InteropFileEntry) => {
                    dynamicFiles.add(toUnixPath(path.resolve(file.filePath)));
                });
            } else {
                packageRoots.push(toUnixPath(path.resolve(target.moduleInfo.modulePath)));
            }
        });
        return { dynamicFiles, packageRoots };
    }

    /**
     * Decides whether a dependency item participates in the ohmurl map.
     * Without an index (strip disabled) every item passes. With an index, an item is
     * kept only if its source file is a configured dynamic entry, or lives inside a
     * package referenced as a whole; items without a source file are dropped.
     */
    private shouldIncludeInOhmUrlMap(item: DependencyItem, interopEntries?: InteropDynamicEntries): boolean {
        if (interopEntries === undefined) {
            return true;
        }
        if (!item.sourceFilePath) {
            return false;
        }
        const filePath = toUnixPath(path.resolve(item.sourceFilePath));
        if (interopEntries.dynamicFiles.has(filePath)) {
            return true;
        }
        return interopEntries.packageRoots.some((root: string) => isSubPathOf(filePath, root));
    }

    private collectModuleDependencies(): void {
        this.moduleInfos.forEach((moduleInfo: ModuleInfo) => {
            let [dynamicDepModules, staticDepModules] = this.getDependencyModules(moduleInfo);
            moduleInfo.dynamicDependencyModules = dynamicDepModules;
            moduleInfo.staticDependencyModules = staticDepModules;
        });
    }

    // ModuleFiles contain static file information of hsp and the packages that hsp depends on
    // This field only serves hsp
    protected collectModuleFiles(): void {
        if (!this.buildConfig.moduleFiles || this.buildConfig.moduleFiles.length === 0) {
            return;
        }

        const moduleFiles = this.buildConfig.moduleFiles;
        for (const moduleFile of moduleFiles) {
            let packageName = moduleFile.packageName;
            if (!this.moduleInfos.has(packageName)) {
                throw new DriverError(
                    LogDataFactory.newInstance(
                        ErrorCode.BUILDSYSTEM_PACKAGENAME_NOT_INCLUDED_IN_MODULEINFOS,
                        `Package '${packageName}' is not included in moduleInfos.`
                    )
                );
            }
            this.moduleInfos.get(packageName)!.staticFiles = moduleFile.staticFiles;
        }
    }
    protected collectModuleInfos(): void {
        // NOTE: workaround for frameworkMode
        if (this.hasMainModule && (!this.mainPackageName || !this.mainModuleRootPath || !this.mainSourceRoots)) {
            throw new DriverError(
                LogDataFactory.newInstance(
                    ErrorCode.BUILDSYSTEM_MODULE_INFO_NOT_CORRECT_FAIL,
                    'Main module info is not correct.'
                )
            );
        }

        const mainModuleInfo: ModuleInfo = this.getMainModuleInfo();
        this.moduleInfos.set(this.mainPackageName, mainModuleInfo);

        this.dependencyModuleList.forEach((dependency: DependencyModuleConfig) => {
            if (!checkDependencyModuleInfoCorrectness(dependency)) {
                throw new DriverError(
                    LogDataFactory.newInstance(
                        ErrorCode.BUILDSYSTEM_DEPENDENT_MODULE_INFO_NOT_CORRECT_FAIL,
                        'Dependent module info is not correct.'
                    )
                );
            }
            if (this.moduleInfos.has(dependency.packageName)) {
                return;
            }
            // NOTE: workaround
            // NOTE: to be refactored
            const getNormalizedEntryFile = (dependency: DependencyModuleConfig): string => {
                if (path.isAbsolute(dependency.entryFile)) {
                    return path.relative(dependency.modulePath, dependency.entryFile)
                }
                return dependency.entryFile
            }

            let moduleInfo: ModuleInfo = {
                isMainModule: false,
                moduleName: dependency.moduleName,
                packageName: dependency.packageName,
                bundleName: dependency.bundleName,
                bundleType: dependency.bundleType,
                moduleRootPath: dependency.modulePath,
                moduleType: dependency.moduleType,
                sourceRoots: dependency.sourceRoots,
                entryFile: getNormalizedEntryFile(dependency),
                arktsConfigFile: path.resolve(this.cacheDir, dependency.packageName, ARKTSCONFIG_JSON_FILE),
                dynamicDependencyModules: new Map<string, ModuleInfo>(),
                staticDependencyModules: new Map<string, ModuleInfo>(),
                declgenV1OutPath: dependency.declgenV1OutPath,
                declgenV2OutPath: dependency.declgenV2OutPath,
                declgenBridgeCodePath: dependency.declgenBridgeCodePath,
                language: dependency.language,
                declFilesPath: dependency.declFilesPath,
                dependencies: [],
                byteCodeHar: dependency.byteCodeHar,
                abcPath: dependency.abcPath,
                staticFiles: [],
                packageVersion: dependency.packageVersion,
                originalPackageNameMap: dependency.originalPackageNameMap,
                interopConfigPath: dependency.interopConfigPath
            };
            moduleInfo.dependencies = dependency.dependencies?.map(dep => this.resolvePackageName(dep, moduleInfo.originalPackageNameMap)) ?? [];
            this.moduleInfos.set(dependency.packageName, moduleInfo);
            this.moduleInfos.get(this.mainPackageName)!.dependencies.push(dependency.packageName)
        });

        this.collectModuleDependencies();
    }

    protected getMainModuleInfo(): ModuleInfo {
        const mainModuleInfo = this.dependencyModuleList.find((module) =>
            module.packageName === this.mainPackageName
        );
        let moduleInfo: ModuleInfo = {
            isMainModule: true,
            moduleName: mainModuleInfo?.moduleName,
            packageName: this.mainPackageName,
            bundleName: mainModuleInfo?.bundleName,
            bundleType: mainModuleInfo?.bundleType,
            moduleRootPath: mainModuleInfo?.modulePath ?? this.mainModuleRootPath,
            moduleType: mainModuleInfo?.moduleType ?? this.mainModuleType,
            sourceRoots: this.mainSourceRoots,
            entryFile: this.entryFile ?? '',
            arktsConfigFile: path.resolve(this.cacheDir, this.mainPackageName, ARKTSCONFIG_JSON_FILE),
            dynamicDependencyModules: new Map<string, ModuleInfo>(),
            staticDependencyModules: new Map<string, ModuleInfo>(),
            declgenV1OutPath: mainModuleInfo?.declgenV1OutPath ?? this.declgenV1OutPath,
            declgenV2OutPath: mainModuleInfo?.declgenV2OutPath ?? this.declgenV2OutPath,
            declgenBridgeCodePath: mainModuleInfo?.declgenBridgeCodePath ?? this.declgenBridgeCodePath,
            byteCodeHar: this.byteCodeHar,
            language: mainModuleInfo?.language ?? LANGUAGE_VERSION.ARKTS_1_2,
            declFilesPath: mainModuleInfo?.declFilesPath,
            dependencies: [],
            staticFiles: [],
            packageVersion: mainModuleInfo?.packageVersion,
            originalPackageNameMap: mainModuleInfo?.originalPackageNameMap,
            interopConfigPath: mainModuleInfo?.interopConfigPath
        };
        moduleInfo.dependencies = mainModuleInfo?.dependencies?.map(dep => this.resolvePackageName(dep, moduleInfo.originalPackageNameMap)) ?? [];
        return moduleInfo;
    }

    protected processEntryFiles(): void {
        this.entryFiles.forEach((file: string) => {
            if (this.fileToModule.has(path.resolve(file))) {
                return;
            }
            for (const [_, moduleInfo] of this.moduleInfos) {
                const relativePath = path.relative(moduleInfo.moduleRootPath, file);
                if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
                    continue;
                }
                this.fileToModule.set(path.resolve(file), moduleInfo);
                return;
            }
            throw new DriverError(
                LogDataFactory.newInstance(
                    ErrorCode.BUILDSYSTEM_FILE_NOT_BELONG_TO_ANY_MODULE_FAIL,
                    'File does not belong to any module in moduleInfos.',
                    '',
                    file
                )
            );
        });
        const declFilter = (file: string): boolean => {
            return !file.endsWith(DECL_ETS_SUFFIX) && !file.endsWith(DECL_ATS_SUFFIX) && !file.endsWith(ETSCACHE_SUFFIX);
        };
        if (!this.buildConfig.enableDeclgenEts2Ts && !this.buildConfig.frameworkMode) {
            this.entryFiles = new Set([...this.entryFiles].filter(declFilter));
        }
    }

    protected processBuildConfigForObfuscation(): void {
        genObfuscationConfig(this.buildConfig, this.entryFiles);
    }

    protected processBuildConfig(): void {
        if (this.isReloadMode) {
            return;
        }
        this.statsRecorder.record(formEvent(BuildSystemEvent.COLLECT_MODULES));
        this.collectModuleInfos();
        this.resolveInteropConfigs();
        this.collectModuleFiles();
        // called here, since processing of entryFiles goes further in processEntryFiles
        this.extractDeclarationsFromAbcFile();
        this.logger.printDebug(`ModuleInfos: ${JSON.stringify([...this.moduleInfos], null, 1)}`)
        this.statsRecorder.record(formEvent(BuildSystemEvent.GEN_CONFIGS));
        this.processMockConfig();
        this.generateArkTSConfigForModules();
        this.statsRecorder.record(formEvent(BuildSystemEvent.PROCESS_ENTRY_FILES));
        this.processEntryFiles();

        this.registerDependencyOhmUrlMapEntryFiles();
        this.statsRecorder.record(formEvent(BuildSystemEvent.GEN_OBFUSCATION_CONFIG));
        this.processBuildConfigForObfuscation();
    }

    private registerDependencyOhmUrlMapEntryFiles(): void {
        // Only when: not declgen ets2ts mode, main module is hybrid (hap, feature or hsp)
        if (!this.buildConfig.enableDeclgenEts2Ts && this.isHybridMainModule) {
            const depMapEtsPaths: string[] = this.useSingleOhmUrlMap
                ? [this.getSingleOhmUrlMapEtsPath()]
                : [this.getBundleNamePrefixedOhmUrlMapEtsPath(), this.getUnprefixedOhmUrlMapEtsPath()];
            depMapEtsPaths.forEach((depMapEtsPath: string) => {
                this.entryFiles.add(depMapEtsPath);
                this.fileToModule.set(depMapEtsPath, this.moduleInfos.get(this.mainPackageName)!);
            });
        }
    }

    protected backwardCompatibilityWorkaroundStub(): void {
        if (this.isReloadMode) {
            return;
        }
        const mainModule: ModuleInfo = this.moduleInfos.get(this.mainPackageName)!
        // NOTE: workaround (just to add entryFile to mainModule)
        // NOTE: to be refactored
        const mainModuleFileList: string[] = [...this.fileToModule.entries()].filter(([_, module]: [string, ModuleInfo]) => {
            return module.isMainModule
        }).map(([file, _]: [string, ModuleInfo]) => {
            return file
        })
        mainModule.entryFile = mainModuleFileList[0]

        this.logger.printDebug(`mainModule entryFile: ${mainModule.entryFile}`)
    }

    public async runSimultaneous(): Promise<void> {
        this.statsRecorder.record(formEvent(BuildSystemEvent.RUN_SIMULTANEOUS));

        if (this.entryFiles.size === 0) {
            this.statsRecorder.record(formEvent(BuildSystemEvent.RUN_LINKER));
            // if there is no entry files, just need to merge the abc files of har packages
            // that may be relied on, e.g., a dynamic hap relying on a static bytecode har
            this.mergeAbcFiles([]);
            return;
        }
        const mainModule: ModuleInfo = this.moduleInfos.get(this.mainPackageName)!;
        let arktsConfigFile: string = mainModule.arktsConfigFile;
        const content: FileInfo[] = []
        this.entryFiles.forEach((file: string) => { content.push({ input: file, output: '' }); });

        // Just to init
        Ets2panda.getInstance(this.buildConfig)
        const res = this.compile('SimultaneousBuildId', {
            contentType: JobContentType.CLUSTER,
            content: content,
            arktsConfig: arktsConfigFile,
            moduleName: mainModule.packageName,
            moduleRoot: mainModule.moduleRootPath,
            declgenConfig: {
                output: mainModule.declgenV2OutPath!
            },
            jobType: CompileJobType.ABC
        }, false);
        Ets2panda.destroyInstance();

        if (!res) {
            throw new Error('Simultaneous build failed.');
        }

        this.statsRecorder.record(formEvent(BuildSystemEvent.RUN_LINKER));
        this.mergeAbcFiles([path.resolve(this.cacheDir, MERGED_INTERMEDIATE_FILE)]);
    }

    private readChangeFileList(): Set<string> {
        const listPath: string | undefined = this.buildConfig.reload?.changedFileList;
        if (!listPath || !fs.existsSync(listPath)) {
            return new Set<string>();
        }

        // changefilelist_static.json5 holds a JSON5 object with several fields;
        // only modifiedStaticFiles (of { filePath } entries) describes the files to recompile
        const content: { modifiedStaticFiles?: { filePath: string }[] } =
            require('json5').parse(fs.readFileSync(listPath, 'utf-8'));
        return new Set<string>((content.modifiedStaticFiles ?? []).map((item) => item.filePath));
    }

    public async runSimultaneousForReload(): Promise<void> {
        this.statsRecorder.record(formEvent(BuildSystemEvent.RUN_SIMULTANEOUS));

        this.entryFiles = this.readChangeFileList();
        if (this.entryFiles.size === 0) {
            this.logger.printInfo('No changed files for reload, skip.');
            return;
        }

        ensurePathExists(path.join(this.reloadIntermediateDir, MERGED_INTERMEDIATE_FILE));

        const arktsConfigFile: string = path.resolve(this.cacheDir, this.mainPackageName, ARKTSCONFIG_JSON_FILE);
        const content: FileInfo[] = [];
        this.entryFiles.forEach((file: string) => {
            content.push({
                input: file,
                output: ''
            }); 
        });

        // Just to init
        Ets2panda.getInstance(this.buildConfig);
        const res = this.compile('ReloadBuildId', {
            contentType: JobContentType.CLUSTER,
            content: content,
            arktsConfig: arktsConfigFile,
            moduleName: this.mainPackageName,
            moduleRoot: this.mainModuleRootPath,
            declgenConfig: {
                output: this.buildConfig.declgenV2OutPath!
            },
            jobType: CompileJobType.ABC
        }, false);
        Ets2panda.destroyInstance();

        if (!res) {
            throw new Error('Reload build failed.');
        }

        this.statsRecorder.record(formEvent(BuildSystemEvent.RUN_LINKER));
        this.mergeAbcFilesForReload(path.resolve(this.reloadIntermediateDir, MERGED_INTERMEDIATE_FILE));
    }

    public async runParallel(): Promise<void> {
        if (this.entryFiles.size === 0) {
            // in case of ENABLE_CLUSTERS is set to false and there is no entry files
            await this.runSimultaneous();
            return;
        }
        this.clearDeclOutputDir();
        this.statsRecorder.record(formEvent(BuildSystemEvent.DEPENDENCY_ANALYZER));
        const depAnalyzer = this.getDepAnalyzer();
        const allOutputs: string[] = [];
        const buildGraph = depAnalyzer.getGraph(this.entryFiles, this.fileToModule, this.moduleInfos, allOutputs);
        if (!buildGraph.hasNodes()) {
            this.logger.printWarn('Nothing to compile. Exiting...')
            this.mergeAbcFiles(allOutputs);
            return;
        }

        this.statsRecorder.record(formEvent(BuildSystemEvent.RUN_PARALLEL));

        let workerNum = DEFAULT_WORKER_NUMS;
        if (this.buildConfig.compileMode === COMPILE_MODE.MEMORY) {
            workerNum--;
        }
        const taskManager = new TaskManager<ProcessCompileTask>(handleCompileProcessWorkerExit, false, workerNum);
        const workerFactory = new DriverProcessFactory(
            path.resolve(__dirname, 'compile_process_worker.js'),
            ['process child:' + __filename],
            {
                stdio: ['inherit', 'inherit', 'inherit', 'ipc']
            }
        );
        taskManager.startWorkers(workerFactory);

        const newNodes: GraphNode<ProcessCompileTask>[] = [];
        for (const node of buildGraph.nodes) {
            newNodes.push({
                id: node.id,
                data: {
                    ...node.data,
                    buildConfig: this.buildConfig
                },
                predecessors: node.predecessors,
                descendants: node.descendants,
            })
        }
        const newGraph: Graph<ProcessCompileTask> = Graph.createGraphFromNodes(newNodes);

        if (this.enableDebugOutput) {
            for (const node of buildGraph.nodes) {
                this.logger.printDebug(`DepGraph node: ${node.id}: ${JSON.stringify(node.data.content, null, 1)}`);
            }
        }

        taskManager.buildGraph = newGraph;
        taskManager.initTaskQueue();
        const res = await taskManager.finish();

        if (!res) {
            const logData = LogDataFactory.newInstance(
                ErrorCode.BUILDSYSTEM_ERRORS_OCCURRED,
                'One or more errors occured.'
            );
            this.logger.printError(logData);
            throw new Error('Parallel run failed.');
        }

        this.statsRecorder.record(formEvent(BuildSystemEvent.RUN_LINKER));
        this.mergeAbcFiles(allOutputs);
    }

    public async runConcurrent(): Promise<void> {
        // NOTE: TBD
        throw new DriverError(
            LogDataFactory.newInstance(
                ErrorCode.BUILDSYSTEM_COMPILE_ABC_FAIL,
                'Concurrent mode is currently unavailable.'
            )
        )
    }

    private declgenV1(job: CompileJobInfo): boolean {
        let declgenJob: DeclgenV1JobInfo = {
            ...job,
            fileToModuleMap: Object.fromEntries(this.fileToModule.entries())
        };

        let result = true;
        const ets2panda = Ets2panda.getInstance();
        ets2panda.initalize();
        try {
            ets2panda.declgenV1(declgenJob, this.skipDeclCheck, this.genDeclAnnotations)
        } catch (error) {
            // Report the error, do not crash the declgen process
            const err = error as DriverError
            this.logger.printError(err.logData)
            result = false;
        } finally {
            ets2panda.finalize()
        }
        return result;
    }


    public async generateDeclarationV1(): Promise<void> {
        this.statsRecorder.record(formEvent(BuildSystemEvent.DEPENDENCY_ANALYZER));
        const depAnalyzer = this.getDepAnalyzer();
        const buildGraph = depAnalyzer.getGraph(this.entryFiles, this.fileToModule, this.moduleInfos, []);
        if (!buildGraph.hasNodes()) {
            this.logger.printWarn('Nothing to compile. Exiting...')
            return;
        }

        this.statsRecorder.record(formEvent(BuildSystemEvent.DECLGEN_V1_SEQUENTIAL));

        const jobs: CompileJobInfo[] = Graph.topologicalSort(buildGraph)
            .map((nodeId: string) => {
                return buildGraph.getNodeById(nodeId);
            })
            .map((node) => {
                return node.data;
            });

        // Just to init
        Ets2panda.getInstance(this.buildConfig)

        let success: boolean = true;
        while (jobs.length > 0) {
            let job: CompileJobInfo = jobs.shift()!;
            const res: boolean = this.declgenV1(job)
            success = res && success;
        }

        Ets2panda.destroyInstance();

        if (!success) {
            throw new DriverError(
                LogDataFactory.newInstance(
                    ErrorCode.BUILDSYSTEM_ERRORS_OCCURRED,
                    'One or more errors occured.'
                )
            );
        }
    }

    private extractDeclarationsFromAbcFile(): void {
        if (this.buildConfig.dependentModuleList === undefined) {
            return;
        }
        const ets2panda: Ets2panda = Ets2panda.getInstance(this.buildConfig)
        const currentPackage = this.mainPackageName;
        const currentPackageDependenciesNames = this.buildConfig.dependentModuleList.find(pack => pack.packageName === currentPackage)?.dependencies;
        const currentPackageDependencies = this.buildConfig.dependentModuleList.filter(pack => currentPackageDependenciesNames?.includes(pack.packageName));
        let extractedDeclarations: string[] = [];
        // transitive dependencies currently are not processed
        for (const dep of currentPackageDependencies) {
            // better to move this check to projectionConfig validation
            if (dep.language != LANGUAGE_VERSION.ARKTS_1_2 && dep.language != LANGUAGE_VERSION.ARKTS_HYBRID) {
                continue;
            }
            if (dep.abcPath) {
                // this.cacheDir points to the cache for current package
                // etscache should be stored in the cache for the whole application,
                // since several packages may depend on the same package
                ets2panda.extractDeclarationsFromAbcFile(dep.abcPath, this.cacheDir);
                const packageCache = path.resolve(this.cacheDir, dep.packageName);
                const moduleInfo = this.moduleInfos.get(dep.packageName);
                const currentDecls = traverseDirAndFindFilesWithRegExp(packageCache, /\.etscache$/);
                for (const decl of currentDecls) {
                    if (moduleInfo) {
                        this.fileToModule.set(decl, moduleInfo);
                    }
                }
                extractedDeclarations = extractedDeclarations.concat(currentDecls);
            }
        }
        Ets2panda.destroyInstance();

        if (extractedDeclarations.length > 0) {
            this.entryFiles = new Set<string>([...this.entryFiles, ...extractedDeclarations]);
        }
    }

    public async generateDeclarationV1Parallel(): Promise<void> {
        this.statsRecorder.record(formEvent(BuildSystemEvent.DEPENDENCY_ANALYZER));
        this.loadDeclFileMap();
        const depAnalyzer = this.getDepAnalyzer();
        const buildGraph = depAnalyzer.getGraph(this.entryFiles, this.fileToModule, this.moduleInfos, []);
        if (!buildGraph.hasNodes()) {
            this.logger.printWarn('Nothing to compile. Exiting...')
            return;
        }

        this.statsRecorder.record(formEvent(BuildSystemEvent.DECLGEN_V1_PARALLEL));

        const taskManager = new TaskManager<ProcessDeclgenV1Task>(handleDeclgenWorkerExit, true);
        const workerFactory = new DriverProcessFactory(
             path.resolve(__dirname, 'declgen_process_worker.js'),
             ['process child:' + __filename],
             {
                 stdio: ['inherit', 'inherit', 'inherit', 'ipc']
             }
         );
        taskManager.startWorkers(workerFactory);

        const newNodes: GraphNode<ProcessDeclgenV1Task>[] = [];
        const declgenJobs: DeclgenV1JobInfo[] = [];
        const needRegenNodeIds = new Set<string>();
        for (const node of buildGraph.nodes) {
            const filesNeedRegen = this.filterFilesNeedRegeneration(node.data);

            if (filesNeedRegen.length === 0) {
                continue;
            }
            needRegenNodeIds.add(node.id);
            const jobFileToModuleMap = this.buildJobFileToModuleMap(filesNeedRegen);
            const declgenJob: DeclgenV1JobInfo = {
                ...node.data,
                // Override content and contentType to only include files that need regeneration
                content: filesNeedRegen.length ===1
                    ?filesNeedRegen[0]
                    :filesNeedRegen,
                contentType: filesNeedRegen.length === 1
                    ? JobContentType.FILE
                    : JobContentType.CLUSTER,
                fileToModuleMap: jobFileToModuleMap
            };
            declgenJobs.push(declgenJob);
            newNodes.push({
                id: node.id,
                data: { ...declgenJob, buildConfig: this.buildConfig },
                predecessors: node.predecessors,
                descendants: node.descendants,
            });
        }

        // Prune edges that reference nodes which are not being regenerated.
        // The retained nodes still carry predecessor/descendant ids that point to
        // filtered-out nodes; leaving them dangling makes Graph.createGraphFromNodes
        // fail in verify(). New Set instances are used so the original buildGraph
        // nodes are left untouched. needRegenNodeIds is fully populated by now, so
        // this must happen after the loop above.
        for (const newNode of newNodes) {
            newNode.predecessors = new Set(
                [...newNode.predecessors].filter((id: string) => needRegenNodeIds.has(id))
            );
            newNode.descendants = new Set(
                [...newNode.descendants].filter((id: string) => needRegenNodeIds.has(id))
            );
        }

        await this.backupDeclgenFiles(declgenJobs);

        const newGraph: Graph<ProcessDeclgenV1Task> = Graph.createGraphFromNodes(newNodes);

        taskManager.buildGraph = newGraph;
        taskManager.initTaskQueue();

        await taskManager.finish();

        await this.updateDeclFileMapForJobs(declgenJobs);
        await this.saveDeclFileMap();
    }
}
