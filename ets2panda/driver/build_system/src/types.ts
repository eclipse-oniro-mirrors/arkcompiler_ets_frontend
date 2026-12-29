/**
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

import type { BytecodeObfuscationConfig } from './obfuscation/obfuscation_bytecode_config';
import type { MergedConfig } from './obfuscation/obfuscation_merged_config';
import type { LogData } from './logger';

export enum RECORD_TYPE {
    DEFAULT_TYPE = 'OFF',
    ON_TYPE = 'ON',
}

export enum BUILD_MODE {
    DEBUG = 'Debug',
    RELEASE = 'Release'
};

export enum CLUSTERING_METHOD {
    BASELINE = 'baseline',
    SIZE_BASED = 'size_based',
    AFFINITY = 'affinity',
    NO_SORT = 'no_sort',
    BFS = 'bfs'
};

export enum COMPILE_MODE {
    MEMORY = 'memory',
    PERFORMANCE = 'performance',
}

export enum BUILD_TYPE {
    BUILD = 'build',
    PREVIEW = 'preview',
    HOT_RELOAD = 'hotReload',
    COLD_RELOAD = 'coldReload'
}

export enum OHOS_MODULE_TYPE {
    HAP = 'hap',
    FEATURE = 'feature',
    SHARED = 'shared',
    HAR = 'har',
    ENTRY = 'entry'
}

export function isHarOrHsp(moduleType: OHOS_MODULE_TYPE): boolean {
    return moduleType === OHOS_MODULE_TYPE.HAR || moduleType === OHOS_MODULE_TYPE.SHARED;
}

export enum WorkerMessageType {
    DECL_GENERATED = 'DECL_GENERATED',
    ABC_DECL_GENERATED = 'ABC_DECL_GENERATED',
    ABC_COMPILED = 'ABC_COMPILED',
    ERROR_OCCURED = 'ERROR_OCCURED',
    ASSIGN_TASK = 'ASSIGN_TASK',
    TASK_FINISHED = 'TASK_FINISHED',
    LOG = 'LOG',
    BUILD = 'BUILD',
    SUB_RESPONSE = 'SUB_RESPONSE'
}

export interface WorkerDeclGeneratedMessage {
    type: WorkerMessageType.DECL_GENERATED;
    data: { taskId: string };
}

export interface WorkerAbcDeclGeneratedMessage {
    type: WorkerMessageType.ABC_DECL_GENERATED;
    data: { taskId: string };
}

export interface WorkerAbcCompiledMessage {
    type: WorkerMessageType.ABC_COMPILED;
    data: { taskId: string };
}

export interface WorkerErrorMessage {
    type: WorkerMessageType.ERROR_OCCURED;
    data: { taskId: string; error: LogData | LogData[] };
}

export interface WorkerTaskFinishedMessage {
    type: WorkerMessageType.TASK_FINISHED;
}

export interface WorkerTextLogMessage {
    type: WorkerMessageType.LOG;
    data: { level: LogLevel.INFO | LogLevel.WARN | LogLevel.DEBUG; message: string };
}

export interface WorkerErrorLogMessage {
    type: WorkerMessageType.LOG;
    data: { level: LogLevel.ERROR | LogLevel.ERROR_AND_EXIT; error: LogData };
}

export interface MainToWorkerMessage {
    type: WorkerMessageType.BUILD;
    config: BuildConfig;
}

export interface WorkerToMainMessage {
    type: WorkerMessageType.SUB_RESPONSE;
    success: boolean;
    errMsg?: string;
}

export type WorkerLogMessage = WorkerTextLogMessage | WorkerErrorLogMessage;

export type WorkerMessage =
    | WorkerDeclGeneratedMessage
    | WorkerAbcDeclGeneratedMessage
    | WorkerAbcCompiledMessage
    | WorkerErrorMessage
    | WorkerTaskFinishedMessage
    | WorkerLogMessage
    | WorkerToMainMessage
    | MainToWorkerMessage;

export enum LogLevel {
    INFO = 'INFO',
    WARN = 'WARN',
    DEBUG = 'DEBUG',
    ERROR = 'ERROR',
    ERROR_AND_EXIT = 'ERROR_AND_EXIT',
}

// ProjectConfig begins
export interface PluginsConfig {
    [pluginName: string]: string;
}

export interface PathsConfig {
    [pathName: string]: string[];
}

export interface BuildBaseConfig {
    buildType: BUILD_TYPE;
    buildMode: BUILD_MODE;
    es2pandaMode: ES2PANDA_MODE;
    hasMainModule: boolean;
    isBuildConfigModified?: boolean;
    recordType?: 'OFF' | 'ON';
    dumpDependencyGraph?: boolean;
    dumpPerf?: boolean;
    isStrictMode?: boolean;
    /** AOP transform library path (bytecode pipeline). */
    transformLib?: string;
    compileMode?: COMPILE_MODE;
}

export interface ArkTSGlobal {
    filePath: string;
    config: object;
    compilerContext: {
        program: object;
        peer: object
    };
    es2panda: {
        _DestroyContext: Function;
        _MemInitialize: Function;
        _MemFinalize: Function;
        _CreateGlobalContext: Function;
        _DestroyGlobalContext: Function;
        _SetUpSoPath: Function;
        _FreeCompilerPartMemory: Function;
    }
}

export interface ArkTS {
    Config: {
        create: Function;
    };
    Context: {
        createFromString: Function;
        createFromStringWithHistory: Function;
        createCacheContextFromFile: Function;
        createContextSimultaneousMode: Function;
    };
    EtsScript: {
        fromContext: Function;
    };
    proceedToState: Function;
    createTsDeclgen: Function;
    generateTsDeclarationsAfterParsed: Function;
    generateTsDeclarationsAfterCheck: Function;
    writeTsDeclarations: Function;
    destroyTsDeclgen: Function;
    formOutputPathForFile: Function;
    generateStaticDeclarationsFromContext: Function;
    destroyConfig: Function;
    Es2pandaContextState: typeof Es2pandaContextState;
    memInitialize: Function;
    memFinalize: Function;
    createGlobalContext: Function;
    AstNode: AstNode;
    ETSImportDeclaration: ETSImportDeclaration;
    isETSModule: Function;
    isImportSpecifier: Function;
    isETSImportDeclaration: Function;
    factory: {
        createETSModule: Function;
        createImportDeclaration: Function;
        createImportSpecifier: Function;
        createIdentifier: Function;
        updateETSModule: Function;
        createStringLiteral: Function;
    };
    Es2pandaImportKinds: typeof Es2pandaImportKinds;
    ExtractDeclarationsFromAbcFile: Function;
}

export interface KoalaModule {
    arkts: ArkTS;
    arktsGlobal: ArkTSGlobal;
}

export enum Es2pandaContextState {
    ES2PANDA_STATE_NEW = 0,
    ES2PANDA_STATE_PARSED = 1,
    ES2PANDA_STATE_BOUND = 2,
    ES2PANDA_STATE_CHECKED = 3,
    ES2PANDA_STATE_LOWERED = 4,
    ES2PANDA_STATE_ASM_GENERATED = 5,
    ES2PANDA_STATE_BIN_GENERATED = 6,
    ES2PANDA_STATE_ERROR = 7
}

export interface ModuleConfig {
    packageName: string;
    moduleType: OHOS_MODULE_TYPE;
    moduleRootPath: string;
    sourceRoots: string[];
    byteCodeHar: boolean;
    entryFile: string;
    bundleType: string;
    bundleName: string;
}

export interface MockParams {
    mockConfigPath: string;
}

export interface MockConfig {
    isOhosTest?: boolean;
    isLocalTest?: boolean;
    buildLoaderJson?: string;
    hspNameOhmMap?: Record<string, string>;
    harNameOhmMap?: Record<string, string>;
}

export interface PathConfig {
    loaderOutPath: string;
    cachePath: string;
    buildSdkPath: string;
    pandaSdkPath?: string; // path to panda sdk lib/bin, for local test
    pandaStdlibPath?: string; // path to panda sdk stdlib, for local test
    externalApiPaths: string[];
    abcLinkerPath?: string;
    dependencyAnalyzerPath?: string;
    sdkAliasConfigPaths?: string[];
    sdkAliasMap: Map<string, string>;
    interopSDKPaths: Set<string>;
    interopApiPaths: string[];
    mockParams?: MockParams;
    projectRootPath: string;
    arkGuardPath?: string;
    toolChainsPath?: string;
    disAsmStaticPath?: string;
    aceModuleJsonPath?: string;
    aceProfilePath?: string;
    aceModuleRoot?: string;
    // Reload (hotReload/coldReload) mode configuration; absent in normal builds.
    reload?: ReloadConfig;
}

export interface ReloadConfig {
    // True on the first reload invocation: run a full build to lay down the cache
    // (arktsconfig, module infos) that subsequent reloads reuse.
    isFullBuild: boolean;
    // Absolute path to changefilelist_static.json5 (JSON5 object, only modifiedStaticFiles is used);
    // present when isFullBuild is false.
    changedFileList?: string;
    // Output directory of the reload patch abc and the dumped symbol table; always set in reload mode.
    patchAbcPath: string;
}

/**
 * Configuration for framework mode compilation using generate_static_abc gni.
 *
 * In framework mode, the compiler generates static ABC files from framework SDK ETS files.
 * This mode requires additional arktsconfig.json parameters for proper operation.
 */
export interface FrameworkConfig {
    /**
     * Enables or disables framework compilation mode.
     * When enabled (true), activates special processing rules for framework-level
     * compilation, including different output locations and packaging requirements.
     */
    frameworkMode?: boolean;

    /**
     * Determines whether an empty package name should be used.
     * Must be set to true when compiling framework components without a package name.
     */
    useEmptyPackage?: boolean;
}

export interface DeclgenConfig {
    enableDeclgenEts2Ts: boolean;
    declgenV1OutPath?: string;
    declgenV2OutPath: string;
    declgenBridgeCodePath?: string;
    skipDeclCheck?: boolean;
    continueOnError?: boolean;
    genDeclAnnotations?: boolean;
}

export interface LoggerConfig {
    getHvigorConsoleLogger?: Function;
    enableDebugOutput?: boolean;
}

export interface DependencyModuleConfig {
    packageName: string;
    moduleName: string;
    moduleType: string;
    modulePath: string;
    sourceRoots: string[];
    entryFile: string;
    language: string;
    declFilesPath?: string;
    dependencies?: string[];
    abcPath?: string;
    declgenV1OutPath?: string;
    declgenV2OutPath?: string;
    declgenBridgeCodePath?: string;
    byteCodeHar?: boolean;
    bundleType?: string;
    bundleName?: string;
    packageVersion?: string;
    originalPackageNameMap?: Map<string, string>;
    interopConfigPath?: string;
}

export interface ModuleFile {
    packageName: string;
    staticFiles: string[];
}

export interface ObfuscationSystemConfig {
    obfuscationOptions?: ObfuscationOptions;
    mergedObConfig?: MergedConfig;
    bytecodeObfuscationConfig?: BytecodeObfuscationConfig;
}

export interface RuleOptions {
    enable?: boolean;
    files?: string | string[];
    rules?: string[];
}

export interface Obfuscation {
    ruleOptions?: RuleOptions;
    consumerFiles?: string | string[];
    consumerRules?: string[];
    libDir: string;
}

export interface ObfuscationConfig {
    selfConfig?: Obfuscation;
    dependencies: ObfuscationDependencies;
}

export interface ObfuscationDependencies {
    libraries: Obfuscation[];
    hspLibraries: Obfuscation[];
    hars: string[];
    hsps: string[];
}

export interface ModuleJsonConfig {
    module?: {
        name?: string;
        appStartup?: string;
        pages?: string;
        srcEntrance?: string;
        srcEntry?: string;
        abilities?: AbilityConfig[];
        extensionAbilities?: AbilityConfig[];
        packageName?: string;
    };
}

export interface AbilityConfig {
    srcEntry?: string;
    srcEntrance?: string;
    metadata?: Array<{
        name?: string;
        value?: string;
        resource?: string;
    }>;
}

export interface StartupTask {
    srcEntry?: string;
}

export interface CardFormConfig {
    type?: string;
    uiSyntax?: string;
    src: string;
}

export interface StartupConfig {
    configEntry?: string;
    startupTasks?: StartupTask[];
}

export interface EntryConfig {
    src?: string[];
}

export interface ObfuscationOptions extends ObfuscationConfig {
    sdkApis: string[];
    obfuscationCacheDir: string;
    exportRulePath: string;
}

export interface DeclFileNameCacheConfig {
    nameCachePath: string;
}

export interface BuildConfig extends BuildBaseConfig, DeclgenConfig, LoggerConfig, ModuleConfig, PathConfig, FrameworkConfig, ObfuscationSystemConfig, MockConfig {
    plugins: PluginsConfig;
    paths: PathsConfig; // paths config passed from template to generate arktsconfig.json "paths" configs.
    compileFiles: string[];
    dependencyModuleList: DependencyModuleConfig[];
    aliasConfig: Record<string, Record<string, AliasConfig>>;
    // NOTE: left to be backward compatible with old version of build config
    // TO BE REMOVED!!
    dependentModuleList: DependencyModuleConfig[];
    moduleFiles: ModuleFile[];
    declFileNameCacheConfig?: DeclFileNameCacheConfig;
    compatibleSdkVersion: number;
    minMinorAPIVersion: number;
    minPatchAPIVersion: number;
    interopConfigPath?: string;
}
// ProjectConfig ends

export interface ModuleInfo {
    isMainModule: boolean;
    packageName: string;
    moduleRootPath: string;
    moduleType: string;
    sourceRoots: string[];
    entryFile: string;
    arktsConfigFile: string;
    declgenV1OutPath?: string;
    declgenV2OutPath?: string;
    declgenBridgeCodePath?: string;
    dependencies: string[];
    staticDependencyModules: Map<string, ModuleInfo>;
    dynamicDependencyModules: Map<string, ModuleInfo>;
    language?: string;
    declFilesPath?: string;
    abcPath?: string;
    frameworkMode?: boolean;
    useEmptyPackage?: boolean;
    byteCodeHar?: boolean;
    staticFiles: string[];
    moduleName?: string;
    bundleType?: string;
    bundleName?: string;
    packageVersion?: string;
    originalPackageNameMap?: Map<string, string>;
    interopConfigPath?: string;
}

export type SetupClusterOptions = {
    clearExitListeners?: boolean;
    execPath?: string;
    execArgs?: string[];
};

export type KPointer = Uint8Array | number | bigint;

export interface AliasConfig {
    originalAPIName: string;
    isStatic: boolean;
}

export interface AstNode {
    kind: string;
    statements: AstNode[];
    source: LiteralNode;
    specifiers: ImportSpecifierNode[];
}

export interface LiteralNode {
    str: string;
    clone: Function;
}

export interface IdentifierNode {
    name: string;
}

export interface ImportSpecifierNode {
    imported?: IdentifierNode;
}

export interface ETSImportDeclaration extends AstNode {
    specifiers: ImportSpecifierNode[];
    source: LiteralNode;
}

export enum Es2pandaImportKinds {
    IMPORT_KINDS_ALL = 0,
}

export enum ES2PANDA_MODE {
    RUN_PARALLEL = 'parallel',
    RUN_CONCURRENT = 'concurrent',
    RUN_SIMULTANEOUS = 'simultaneous',
    RUN = 'sequential'
};

export interface DynamicFileContext {
    filePath: string;
    fileName: string;
    relativePath: string;
    isExcludedDir: boolean;
    dependencySection: Record<string, DependencyItem>;
    prefix?: string;
}

export interface DependencyItem {
    language: string,
    path: string,
    ohmUrl: string,
    sourceFilePath?: string,
    alias?: string[],
    mainFile?: string,
}

export interface InteropDynamicEntries {
    dynamicFiles: Set<string>;
    packageRoots: string[];
}

export interface AtsDependency {
    searchPath?: string[];
    moduleRoot: string;
    entryFile?: string;
}

export interface ExternalDeclPackage {
    paths: string[];
}

export interface CompilerOptions {
    package: string;
    baseUrl: string;
    rootDir: string;
    paths: Record<string, string[]>;
    dependencies: Record<string, DependencyItem>;
    atsDependencies?: Record<string, AtsDependency>;
    externalDeclPackages?: Record<string, ExternalDeclPackage>;
    useEmptyPackage?: boolean;
    cacheDir?: string;
    declgenV2OutPath?: string;
    mock?: Record<string, { source: string }>;
    internalPaths?: string[];
}

export interface ArkTSConfigObject {
    compilerOptions: CompilerOptions;
};

export enum JobContentType {
    FILE = 0b0,
    CLUSTER = 0b1,
}

export interface FileInfo {
    input: string,
    output: string,
}

export interface JobInfo {
    contentType: JobContentType,
    content: FileInfo | FileInfo[],
    arktsConfig: string,
    moduleName: string,
    moduleRoot: string,
}

export enum CompileJobType {
    NONE = 0b00,
    DECL = 0b01,
    ABC = 0b10,
    DECL_ABC = 0b11
}

export interface CompileJobInfo extends JobInfo {
    declgenConfig: DeclgenV2JobConfig;
    jobType: CompileJobType
}

export interface ProcessCompileTask extends CompileJobInfo {
    buildConfig: BuildConfig;
}

export interface DeclgenV2JobConfig {
    output: string;
}

export interface DeclgenV1JobInfo extends JobInfo {
    // Map from file path to its module info, needed when fileList contains files from different modules
    // Uses Record instead of Map for JSON-serializable IPC compatibility (process.send uses JSON)
    fileToModuleMap: Record<string, ModuleInfo>;
}

export interface ProcessDeclgenV1Task extends DeclgenV1JobInfo {
    buildConfig: BuildConfig;
}
export interface DeclFileInfo {
    delFilePath: string;
    declLastModified: number | null;
    glueCodeFilePath?: string;
    glueCodeLastModified?: number | null;
    sourceFilePath: string;
    sourceFileLastModified: number | null;
}

export interface FileItemStatus {
    isSet: boolean;
    value: boolean;
}

export function getDefaultFileItemStatus(): FileItemStatus {
    return {
        isSet: false,
        value: false
    };
}

export interface FileChangeStatus {
    hashChanged: FileItemStatus;
    abcOutdated: FileItemStatus;
    declOutdated: FileItemStatus;
}

export function getDefaultFileChangeStatus(): FileChangeStatus {
    return {
        hashChanged: getDefaultFileItemStatus(),
        abcOutdated: getDefaultFileItemStatus(),
        declOutdated: getDefaultFileItemStatus()
    };
}
