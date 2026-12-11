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

import { FileManager } from '../../../src/plugins/FileManager';
import { LANGUAGE_VERSION } from '../../../src/pre_define';
import * as utils from '../../../src/util/utils';

// This test suite is for the FileManager class, which manages file paths and language versions in the build system.
describe('class FileManager', () => {
    const mockBuildConfig = {
        dependencyModuleList: [
            {
                packageName: 'modA',
                modulePath: '/mock/path/modA',
                language: LANGUAGE_VERSION.ARKTS_1_2
            }
        ],
        externalApiPaths: ['/mock/staticApi'],
        buildSdkPath: '/mock/sdk',
        compileFiles: ['/mock/project/main.ets']
    };

    afterEach(() => {
        jest.restoreAllMocks();
        FileManager.cleanFileManagerObject();
        FileManager.arkTSModuleMap.clear();
        FileManager.staticApiPath.clear();
        FileManager.dynamicApiPath.clear();
        FileManager.stdLibPath.clear();
        // Make tsc ignore the access of private member or type error
        // @ts-ignore
        FileManager.buildConfig = undefined;
    });

    test('initialize singleton && static properties', () => {
        FileManager.init(mockBuildConfig as any);
        expect(FileManager.getInstance()).toBeInstanceOf(FileManager);
        expect(FileManager.buildConfig).toEqual(mockBuildConfig);
        expect(FileManager.staticApiPath.size).toBe(1);
        expect(FileManager.dynamicApiPath.size).toBe(2);
        expect(FileManager.arkTSModuleMap.size).toBe(1);
        expect(FileManager.stdLibPath.size).toBe(1);
        FileManager.init(mockBuildConfig as any);
        const instance = FileManager.getInstance();
        FileManager.init({
            ...mockBuildConfig,
            buildSdkPath: '/another/path'
        } as any);
        expect(FileManager.getInstance()).toBe(instance);
    });

    test('add staticApiPath && dynamicApiPath in initSDK', () => {
        FileManager.initSDK(new Set(['/api1', '/api2']), '/sdk/path');
        expect(FileManager.staticApiPath.has('/api1')).toBe(true);
        expect(FileManager.staticApiPath.has('/api2')).toBe(true);
        expect(FileManager.dynamicApiPath.size).toBe(2);
    });

    test('add stdLibPath in initStdlib', () => {
        FileManager.initStdlib('/sdk/path');
        expect(FileManager.stdLibPath.size).toBe(1);
        const [stdLibPath] = Array.from(FileManager.stdLibPath);
        expect(stdLibPath).toBe('/sdk/path/build-tools/ets2panda/lib');
    });

    test('empty externalApiPath in initSDK', () => {
        FileManager.initSDK(new Set(), '/sdk/path');
        expect(FileManager.staticApiPath.size).toBe(0);
        expect(FileManager.dynamicApiPath.size).toBe(2);
    });

    test('get language version', () => {
        FileManager.init(mockBuildConfig as any);
        let fm = FileManager.getInstance();
        jest.spyOn(utils, 'isStaticSource').mockReturnValue(false);
        expect(fm.getLanguageVersionByFilePath('/mock/staticApi/abc.ets')).toBe(LANGUAGE_VERSION.ARKTS_1_2);
        const [dynPath] = Array.from(FileManager.dynamicApiPath);
        expect(fm.getLanguageVersionByFilePath(`${dynPath}/abc.ets`)).toBe(LANGUAGE_VERSION.ARKTS_1_1);
        expect(fm.getLanguageVersionByFilePath('/mock/project/main.ets')).toBe(LANGUAGE_VERSION.ARKTS_1_2);
        expect(fm.getLanguageVersionByFilePath('/mock/path/modA/file.ets')).toBe(LANGUAGE_VERSION.ARKTS_1_2);
        expect(fm.getLanguageVersionByFilePath('/other/path/file.ets')).toBe(LANGUAGE_VERSION.ARKTS_1_1);
        expect(fm.getLanguageVersionByFilePath('/mock/sdk/build-tools/ets2panda/lib/file.ets')).toBe(LANGUAGE_VERSION.ARKTS_1_2);
        FileManager.init({
            ...mockBuildConfig,
            dependencyModuleList: [
                {
                    packageName: 'modH',
                    modulePath: '/mock/hybrid',
                    language: LANGUAGE_VERSION.ARKTS_HYBRID
                }
            ]
        } as any);
        fm = FileManager.getInstance();
        // Make tsc ignore the access of private member or type error
        // @ts-ignore
        jest.spyOn(utils, 'isStaticSource').mockReturnValue(true);
        expect(fm.getLanguageVersionByFilePath('/mock/hybrid/file.ets')).toBe(LANGUAGE_VERSION.ARKTS_1_2);
        FileManager.init({
            dependencyModuleList: [
                {
                    packageName: 'modH',
                    modulePath: '/mock/hybrid',
                    language: LANGUAGE_VERSION.ARKTS_HYBRID
                }
            ],
            externalApiPaths: [],
            buildSdkPath: '/mock/sdk',
            compileFiles: []
        } as any);
        fm = FileManager.getInstance();
        // Make tsc ignore the access of private member or type error
        // @ts-ignore
        jest.spyOn(utils, 'isStaticSource').mockReturnValue(false);
        expect(fm.getLanguageVersionByFilePath('/mock/hybrid/file.ets')).toBe(LANGUAGE_VERSION.ARKTS_1_1);

        FileManager.cleanFileManagerObject();
        FileManager.staticApiPath.clear();
        FileManager.dynamicApiPath.clear();
        FileManager.arkTSModuleMap.clear();
        // Make tsc ignore the access of private member or type error
        // @ts-ignore
        FileManager.buildConfig = { compileFiles: [] };
        fm = FileManager.getInstance();
        expect(fm.getLanguageVersionByFilePath('/any/path/file.ets')).toBe(LANGUAGE_VERSION.ARKTS_1_1);
        FileManager.init({
            dependencyModuleList: [
                {
                    packageName: 'modB',
                    modulePath: '/mock/path/modB',
                    language: LANGUAGE_VERSION.ARKTS_1_2
                }
            ],
            externalApiPaths: [],
            buildSdkPath: '/mock/sdk',
            compileFiles: []
        } as any);
        fm = FileManager.getInstance();
        expect(fm.getLanguageVersionByFilePath('/mock/path/modB/file.ets')).toBe(LANGUAGE_VERSION.ARKTS_1_1);
    });

    test('empty dependencyModuleList', () => {
        // Make tsc ignore the access of private member or type error
        // @ts-ignore
        FileManager['initLanguageVersionFromDependencyModuleMap']([]);
        expect(FileManager.arkTSModuleMap.size).toBe(0);
    });

    test('clean singleton instance', () => {
        FileManager.init(mockBuildConfig as any);
        FileManager.cleanFileManagerObject();
        // Make tsc ignore the access of private member or type error
        // @ts-ignore
        expect(FileManager.instance).toBeUndefined();
        FileManager.init({
            dependencyModuleList: [],
            externalApiPaths: [],
            buildSdkPath: '/mock/sdk',
            compileFiles: []
        } as any);
        FileManager.cleanFileManagerObject();
        expect(FileManager.getInstance()).toBeInstanceOf(FileManager);
        FileManager.cleanFileManagerObject();
        // Make tsc ignore the access of private member or type error
        // @ts-ignore
        expect(FileManager.instance).toBeUndefined();
        // Make tsc ignore the access of private member or type error
        // @ts-ignore
        FileManager.instance = undefined;
        expect(() => FileManager.cleanFileManagerObject()).not.toThrow();
    });

    test('getLanguageVersionByFilePath handles empty compileFiles', () => {
        FileManager.cleanFileManagerObject();
        // Make tsc ignore the access of private member or type error
        // @ts-ignore
        FileManager.buildConfig = { compileFiles: [] };
        const fm = FileManager.getInstance();
        jest.spyOn(utils, 'isStaticSource').mockReturnValue(false);
        expect(fm.getLanguageVersionByFilePath('/any/path/file.ets')).toBe(LANGUAGE_VERSION.ARKTS_1_1);
    });

    test('getLanguageVersionByFilePath classifies .ats files by context', () => {
        FileManager.init(mockBuildConfig as any);
        const fm = FileManager.getInstance();
        const [dynPath] = Array.from(FileManager.dynamicApiPath);

        expect(fm.getLanguageVersionByFilePath('/other/path/file.ats')).toBe(LANGUAGE_VERSION.ARKTS_1_2);
        expect(fm.getLanguageVersionByFilePath(`${dynPath}/abc.ats`)).toBe(LANGUAGE_VERSION.ARKTS_1_1);
        expect(fm.getLanguageVersionByFilePath('/mock/staticApi/abc.ats')).toBe(LANGUAGE_VERSION.ARKTS_1_2);
        expect(fm.getLanguageVersionByFilePath('/mock/path/modA/file.ats')).toBe(LANGUAGE_VERSION.ARKTS_1_2);
    });

    test('initSDK', () => {
        // Make tsc ignore the access of private member or type error
        // @ts-ignore
        expect(() => FileManager.initSDK(undefined, '/sdk/path')).not.toThrow();
    });

    test('path prefix mismatch - library vs library1', () => {
        FileManager.cleanFileManagerObject();
        FileManager.init({
            dependencyModuleList: [
                {
                    packageName: 'library',
                    modulePath: '/mock/library',
                    language: LANGUAGE_VERSION.ARKTS_1_2
                },
                {
                    packageName: 'library1',
                    modulePath: '/mock/library1',
                    language: LANGUAGE_VERSION.ARKTS_1_1
                }
            ],
            externalApiPaths: [],
            buildSdkPath: '/mock/sdk',
            compileFiles: []
        } as any);
        const fm = FileManager.getInstance();
        jest.spyOn(utils, 'isStaticSource').mockReturnValue(false);
        
        expect(fm.getLanguageVersionByFilePath('/mock/library1/file.ets')).toBe(LANGUAGE_VERSION.ARKTS_1_1);
        expect(fm.getLanguageVersionByFilePath('/mock/library/file.ets')).toBe(LANGUAGE_VERSION.ARKTS_1_2);
        expect(fm.getLanguageVersionByFilePath('/mock/library123/file.ets')).toBe(LANGUAGE_VERSION.ARKTS_1_1);
    });

    test('hybrid declgen product classified by output path', () => {
        FileManager.cleanFileManagerObject();
        FileManager.arkTSModuleMap.clear();
        FileManager.staticApiPath.clear();
        FileManager.dynamicApiPath.clear();
        FileManager.stdLibPath.clear();
        // Make tsc ignore the access of private member or type error
        // @ts-ignore
        FileManager.buildConfig = { compileFiles: [] };
        // Declgen products under modulePath retain their output-path classification.
        FileManager.init({
            dependencyModuleList: [
                {
                    packageName: 'modH',
                    modulePath: '/mock/hybrid',
                    language: LANGUAGE_VERSION.ARKTS_HYBRID,
                    declgenV1OutPath: '/mock/hybrid/declgenV1',
                    declgenV2OutPath: '/mock/hybrid/declgenV2',
                    declgenBridgeCodePath: '/mock/hybrid/declgenBridge'
                }
            ],
            externalApiPaths: [],
            buildSdkPath: '/mock/sdk',
            compileFiles: []
        } as any);
        const fm = FileManager.getInstance();

        // A V2 (dynamic) product is 1.1 even when the first line falsely says 'use static'.
        // Make tsc ignore the access of private member or type error
        // @ts-ignore
        const useStaticSpy = jest.spyOn(utils, 'isStaticSource').mockReturnValue(true);
        expect(fm.getLanguageVersionByFilePath('/mock/hybrid/declgenV2/modH/file.d.ets')).toBe(LANGUAGE_VERSION.ARKTS_1_1);

        // A V1 (static) product is 1.2 even when the first line is NOT 'use static'.
        useStaticSpy.mockReturnValue(false);
        expect(fm.getLanguageVersionByFilePath('/mock/hybrid/declgenV1/modH/file.d.ets')).toBe(LANGUAGE_VERSION.ARKTS_1_2);

        // A bridge-code product is 1.2.
        expect(fm.getLanguageVersionByFilePath('/mock/hybrid/declgenBridge/modH/file.ts')).toBe(LANGUAGE_VERSION.ARKTS_1_2);
        useStaticSpy.mockRestore();

        // Source files under modulePath are still governed by the 'use static' marker.
        // Make tsc ignore the access of private member or type error
        // @ts-ignore
        jest.spyOn(utils, 'isStaticSource').mockReturnValue(true);
        expect(fm.getLanguageVersionByFilePath('/mock/hybrid/src/file.ets')).toBe(LANGUAGE_VERSION.ARKTS_1_2);
        // Make tsc ignore the access of private member or type error
        // @ts-ignore
        jest.spyOn(utils, 'isStaticSource').mockReturnValue(false);
        expect(fm.getLanguageVersionByFilePath('/mock/hybrid/src/file.ets')).toBe(LANGUAGE_VERSION.ARKTS_1_1);
    });

    test('hybrid declgen products outside modulePath classified by output path', () => {
        FileManager.init({
            dependencyModuleList: [
                {
                    packageName: 'modH',
                    modulePath: '/mock/hybrid',
                    language: LANGUAGE_VERSION.ARKTS_HYBRID,
                    declgenV1OutPath: '/mock/build/declgen/v1',
                    declgenV2OutPath: '/mock/build/declgen/v2',
                    declgenBridgeCodePath: '/mock/build/declgen/bridge'
                }
            ],
            externalApiPaths: [],
            buildSdkPath: '/mock/sdk',
            compileFiles: []
        } as any);
        const fm = FileManager.getInstance();

        // Output paths determine the language independently of the source marker.
        // Make tsc ignore the access of private member or type error
        // @ts-ignore
        const useStaticSpy = jest.spyOn(utils, 'isStaticSource').mockReturnValue(true);
        expect(fm.getLanguageVersionByFilePath('/mock/build/declgen/v2/modH/file.d.ets')).toBe(LANGUAGE_VERSION.ARKTS_1_1);

        useStaticSpy.mockReturnValue(false);
        expect(fm.getLanguageVersionByFilePath('/mock/build/declgen/v1/modH/file.d.ets')).toBe(LANGUAGE_VERSION.ARKTS_1_2);
        expect(fm.getLanguageVersionByFilePath('/mock/build/declgen/bridge/modH/file.ts')).toBe(LANGUAGE_VERSION.ARKTS_1_2);
    });

    test('hybrid declgen path prefix boundary - v2 vs v2X', () => {
        FileManager.cleanFileManagerObject();
        FileManager.arkTSModuleMap.clear();
        FileManager.staticApiPath.clear();
        FileManager.dynamicApiPath.clear();
        FileManager.stdLibPath.clear();
        // Make tsc ignore the access of private member or type error
        // @ts-ignore
        FileManager.buildConfig = { compileFiles: [] };
        // declgenV2 path is a prefix of declgenV1 path; boundary matching must
        // prevent a V1 product from being misclassified as V2 (dynamic).
        FileManager.init({
            dependencyModuleList: [
                {
                    packageName: 'modH',
                    modulePath: '/mock/hybrid',
                    language: LANGUAGE_VERSION.ARKTS_HYBRID,
                    declgenV1OutPath: '/mock/hybrid/declgenV2X',
                    declgenV2OutPath: '/mock/hybrid/declgenV2'
                }
            ],
            externalApiPaths: [],
            buildSdkPath: '/mock/sdk',
            compileFiles: []
        } as any);
        const fm = FileManager.getInstance();
        expect(fm.getLanguageVersionByFilePath('/mock/hybrid/declgenV2/modH/file.d.ets')).toBe(LANGUAGE_VERSION.ARKTS_1_1);
        expect(fm.getLanguageVersionByFilePath('/mock/hybrid/declgenV2X/modH/file.d.ets')).toBe(LANGUAGE_VERSION.ARKTS_1_2);
    });
});
