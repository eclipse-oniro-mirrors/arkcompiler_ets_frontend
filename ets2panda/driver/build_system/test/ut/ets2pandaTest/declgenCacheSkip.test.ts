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

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { BuildConfig, CompileJobInfo, KoalaModule } from '../../../src/types';
import { BUILD_TYPE, CompileJobType, Es2pandaContextState, JobContentType } from '../../../src/types';
import { Ets2panda } from '../../../src/util/ets2panda';

// --- koala module mock -------------------------------------------------------
// Names must start with `mock` so the hoisted jest.mock factories may reference them.
const mockGenerateStaticDeclarationsFromContext = jest.fn();
const mockProceedToState = jest.fn();
const mockDestroyConfig = jest.fn();

function createMockKoalaModule(): KoalaModule {
    return {
        arkts: {
            Config: { create: jest.fn(() => ({ peer: {} })) },
            Context: {
                createContextSimultaneousMode: jest.fn(() => ({ program: {}, peer: {} })),
            },
            EtsScript: { fromContext: jest.fn(() => ({})) },
            proceedToState: mockProceedToState,
            formOutputPathForFile: jest.fn((input: string) => input + '.mock.abc'),
            generateStaticDeclarationsFromContext: mockGenerateStaticDeclarationsFromContext,
            destroyConfig: mockDestroyConfig,
            Es2pandaContextState,
        } as any,
        arktsGlobal: {
            config: {},
            compilerContext: undefined as any,
            es2panda: {
                _FreeCompilerPartMemory: jest.fn(),
                _DestroyContext: jest.fn(),
            },
        } as any,
    };
}

const mockKoalaModule = createMockKoalaModule();

jest.mock('../../../src/init/init_koala_modules', () => ({
    initKoalaModules: jest.fn(() => mockKoalaModule)
}));

const mockLogger = {
    printDebug: jest.fn(),
    printInfo: jest.fn(),
    printWarn: jest.fn(),
    printError: jest.fn(),
    printErrorAndExit: jest.fn()
};

jest.mock('../../../src/logger', () => {
    const actual = jest.requireActual('../../../src/logger');
    return {
        Logger: {
            getInstance: jest.fn(() => mockLogger),
            destroyInstance: jest.fn()
        },
        LogDataFactory: actual.LogDataFactory
    };
});

jest.mock('../../../src/plugins/plugins_driver', () => {
    const actual = jest.requireActual('../../../src/plugins/plugins_driver');
    return {
        PluginDriver: {
            getInstance: jest.fn(() => ({
                initPlugins: jest.fn(),
                getPluginContext: jest.fn(() => ({
                    setArkTSProgram: jest.fn(),
                    setArkTSAst: jest.fn()
                })),
                runPluginHook: jest.fn()
            }))
        },
        PluginHook: actual.PluginHook
    };
});

// --- fixtures ----------------------------------------------------------------
let tmpRoot: string;
let cacheDir: string;
let moduleRoot: string;
let declgenV2OutDir: string;

beforeAll(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'declgenCacheSkip-'));
    cacheDir = path.join(tmpRoot, 'cache');
    moduleRoot = path.join(tmpRoot, 'module');
    declgenV2OutDir = path.join(tmpRoot, 'out');
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.mkdirSync(moduleRoot, { recursive: true });
    fs.mkdirSync(declgenV2OutDir, { recursive: true });
});

afterAll(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
});

beforeEach(() => {
    jest.clearAllMocks();
});

afterEach(() => {
    Ets2panda.destroyInstance();
});

function createBuildConfig(): BuildConfig {
    return {
        pandaSdkPath: '/mock/panda/sdk',
        buildSdkPath: '/mock/build/sdk',
        cachePath: cacheDir,
        declgenV2OutPath: declgenV2OutDir,
        projectRootPath: tmpRoot,
        loaderOutPath: '/mock/output',
        compileFiles: [],
        aliasConfig: {},
        interopSDKPaths: new Set(),
        externalApiPaths: [],
        packageName: 'testPackage',
        moduleRootPath: moduleRoot,
        sourceRoots: ['src'],
        dependencyModuleList: [],
        plugins: {},
        paths: {},
        buildType: BUILD_TYPE.BUILD
    } as unknown as BuildConfig;
}

function createDeclJob(inputs: string[]): CompileJobInfo {
    return {
        contentType: JobContentType.CLUSTER,
        content: inputs.map((input: string) => ({ input, output: '' })),
        arktsConfig: path.join(cacheDir, 'arktsconfig.json'),
        moduleName: 'testPackage',
        moduleRoot: moduleRoot,
        declgenConfig: { output: declgenV2OutDir },
        jobType: CompileJobType.DECL
    };
}

// --- compile() declgen skip behavior -------------------------------------------
describe('Ets2panda.compile skips declgen for build cache intermediates', () => {
    test('cache-intermediate file gets no declaration, module source still does', () => {
        const sourceFile = path.join(moduleRoot, 'src', 'Index.ets');
        const cacheIntermediate = path.join(cacheDir, 'intermediate', 'Index.etscache');

        Ets2panda.getInstance(createBuildConfig()).compile('job-1', createDeclJob([sourceFile, cacheIntermediate]));

        expect(mockGenerateStaticDeclarationsFromContext).toHaveBeenCalledTimes(1);
        expect(mockGenerateStaticDeclarationsFromContext).toHaveBeenCalledWith(
            path.resolve(declgenV2OutDir, path.join('src', 'Index.d.ets'))
        );
        expect(mockLogger.printInfo).toHaveBeenCalledWith(
            `[Ets2panda] Skip declgen for build cache intermediate: ${cacheIntermediate}`
        );
    });

    test('no blank directories are created under the cache tree for skipped files', () => {
        // Without the guard, ensurePathExists would create the escaped
        // relative path <out>/../cache/stray (= <tmpRoot>/cache/stray)
        // and leave it empty — the "blank dir" regression this change fixes.
        const strayDir = path.join(cacheDir, 'stray');

        Ets2panda.getInstance(createBuildConfig()).compile(
            'job-2',
            createDeclJob([path.join(strayDir, 'Index.etscache')])
        );

        expect(mockGenerateStaticDeclarationsFromContext).not.toHaveBeenCalled();
        expect(fs.existsSync(strayDir)).toBe(false);
    });

    test('files outside the cache directory are unaffected', () => {
        const sourceFile = path.join(moduleRoot, 'src', 'Other.ets');
        const outsideFile = path.join(tmpRoot, 'sibling', 'Lib.ets');

        Ets2panda.getInstance(createBuildConfig()).compile('job-3', createDeclJob([sourceFile, outsideFile]));

        expect(mockGenerateStaticDeclarationsFromContext).toHaveBeenCalledTimes(2);
        expect(mockLogger.printInfo).not.toHaveBeenCalledWith(
            expect.stringContaining('Skip declgen for build cache intermediate')
        );
    });
});
