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

import * as path from 'path';
import type { BuildConfig, CompileJobInfo } from '../../../src/types';
import { BUILD_TYPE, CompileJobType, JobContentType } from '../../../src/types';
import { Ets2panda } from '../../../src/util/ets2panda';
import { initKoalaModules } from '../../../src/init/init_koala_modules';
import { ensurePathExists, unlinkSync } from '../../../src/util/utils';

jest.mock('../../../src/init/init_koala_modules', () => ({
    initKoalaModules: jest.fn(() => ({}))
}));

jest.mock('../../../src/logger', () => {
    const actual = jest.requireActual('../../../src/logger');
    return {
        Logger: {
            getInstance: jest.fn(() => ({
                printDebug: jest.fn(),
                printInfo: jest.fn(),
                printWarn: jest.fn(),
                printError: jest.fn(),
                printErrorAndExit: jest.fn()
            })),
            destroyInstance: jest.fn()
        },
        LogDataFactory: actual.LogDataFactory
    };
});

jest.mock('../../../src/plugins/plugins_driver', () => ({
    PluginHook: { PARSED: 'PARSED', CLEAN: 'CLEAN' },
    PluginDriver: {
        getInstance: jest.fn(() => ({
            initPlugins: jest.fn(),
            getPluginContext: jest.fn(() => ({ setArkTSProgram: jest.fn(), setArkTSAst: jest.fn() })),
            runPluginHook: jest.fn()
        }))
    }
}));

function createBuildConfig(overrides: Partial<BuildConfig> = {}): BuildConfig {
    return {
        pandaSdkPath: '/mock/panda/sdk',
        buildSdkPath: '/mock/build/sdk',
        cachePath: '/mock/cache',
        projectRootPath: '/mock/project',
        loaderOutPath: '/mock/output',
        compileFiles: [],
        aliasConfig: {},
        interopSDKPaths: new Set(),
        externalApiPaths: [],
        packageName: 'testPackage',
        moduleRootPath: '/mock/module',
        sourceRoots: ['src'],
        dependencyModuleList: [],
        plugins: {},
        paths: {},
        buildType: BUILD_TYPE.BUILD,
        ...overrides
    } as BuildConfig;
}

jest.mock('../../../src/util/utils', () => ({
    ...jest.requireActual('../../../src/util/utils'),
    ensurePathExists: jest.fn(),
    unlinkSync: jest.fn()
}));

jest.mock('../../../src/util/statsRecorder', () => ({
    BS_PERF_DIR: 'perf',
    RecordEvent: { END: 'End' },
    StatisticsRecorder: jest.fn(() => ({
        cluster: jest.fn(), record: jest.fn(), writeSumSingle: jest.fn()
    }))
}));

describe('bytecode HAR static declarations', () => {
    afterEach(() => {
        Ets2panda.destroyInstance();
        jest.clearAllMocks();
    });

    test.each([
        ['single ATS file', JobContentType.FILE, ['src/nested/Page.ats'], ['src/nested/Page.d.ats']],
        ['single ETS file', JobContentType.FILE, ['src/nested/Page.ets'], ['src/nested/Page.d.ets']],
        ['mixed cluster', JobContentType.CLUSTER,
            ['src/nested/Page.ats', 'src/Legacy.ets'],
            ['src/nested/Page.d.ats', 'src/Legacy.d.ets']]
    ])('%s', (_name, contentType, inputs, outputs) => {
        const generateDeclarations = jest.fn();
        const arkts = {
            Config: { create: jest.fn(() => ({ peer: 'config' })) },
            Context: { createContextSimultaneousMode: jest.fn(() => ({ program: {}, peer: 'context' })) },
            Es2pandaContextState: { ES2PANDA_STATE_PARSED: 1, ES2PANDA_STATE_CHECKED: 2 },
            EtsScript: { fromContext: jest.fn(() => ({})) },
            proceedToState: jest.fn(),
            formOutputPathForFile: jest.fn(() => '/mock/output/file.abc'),
            generateStaticDeclarationsFromContext: generateDeclarations,
            destroyConfig: jest.fn()
        };
        (initKoalaModules as jest.Mock).mockReturnValue({
            arkts,
            arktsGlobal: { es2panda: { _DestroyContext: jest.fn() } }
        });
        const config = createBuildConfig({ declgenV2OutPath: '/mock/decl' });
        const files = inputs.map(input => ({ input: path.resolve(config.moduleRootPath, input), output: '' }));
        const job: CompileJobInfo = {
            contentType,
            content: contentType === JobContentType.FILE ? files[0] : files,
            arktsConfig: '/mock/cache/arktsconfig.json',
            moduleName: 'testPackage',
            moduleRoot: config.moduleRootPath,
            declgenConfig: { output: '/mock/decl' },
            jobType: CompileJobType.DECL
        };
        Ets2panda.getInstance(config).compile('declarations', job);

        expect(arkts.Context.createContextSimultaneousMode).toHaveBeenCalledWith(files.map(file => file.input));
        expect(generateDeclarations).toHaveBeenCalledTimes(outputs.length);
        outputs.forEach((output, index) => {
            const expectedPath = path.resolve('/mock/decl', output);
            expect(generateDeclarations).toHaveBeenNthCalledWith(index + 1, expectedPath);
            expect(ensurePathExists).toHaveBeenCalledWith(expectedPath);
            expect(unlinkSync).toHaveBeenCalledWith(expectedPath);
        });
    });
});
