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

import { CLUSTERING_METHOD } from './types';

export const ARKTSCONFIG_JSON_FILE: string = 'arktsconfig.json';
export const MERGED_ABC_FILE: string = 'modules_static.abc';
// symbol table dumped on the first (full-build) reload, fed back via --input-symbol-table on later reloads
export const SYMBOL_TABLE_FILE: string = 'modules_static.st';
// Subdirectory of cachePath holding reload intermediates (intermediate abc,
// linker input, symbol table); only the arklink result goes to patchAbcPath.
export const RELOAD_INTERMEDIATE_DIR: string = 'reload';
export const MERGED_INTERMEDIATE_FILE: string = 'modules_intermediate.abc';
export const LINKER_INPUT_FILE: string = 'fileInfo.txt';
export const DEP_ANALYZER_INPUT_FILE: string = 'dependencyFileInfo.txt';
export const DEP_ANALYZER_OUTPUT_FILE: string = 'dependency.json';
export const DEP_ANALYZER_DIR: string = 'dep_analyzer';
export const INCRE_DEP_ANALYZER_INPUT_FILE: string = 'incre_inputs.txt';
export const INCRE_DEP_ANALYZER_OUTPUT_FILE: string = 'incre_dependency.json';
export const INCRE_COMPILE_FILE: string = 'incre_compile.json';
export const PROJECT_BUILD_CONFIG_FILE: string = 'projectionConfig.json';
export const FILE_HASH_CACHE: string = 'hash_cache.json';
export const DECL_FILE_MAP_NAME: string = 'decl_file_map.json';
export const DECL_ETS_SUFFIX: string = '.d.ets';
export const DECL_ATS_SUFFIX: string = '.d.ats';
export const DECL_TS_SUFFIX: string = '.d.ts';
export const ETS_SUFFIX: string = '.ets';
export const ATS_SUFFIX: string = '.ats';
export const TS_SUFFIX: string = '.ts';
export const JS_SUFFIX: string = '.js';
export const ABC_SUFFIX: string = '.abc';
export const ETSCACHE_SUFFIX: string = '.etscache';

export enum LANGUAGE_VERSION {
    ARKTS_1_2 = '1.2',
    ARKTS_1_1 = '1.1',
    ARKTS_HYBRID = 'hybrid',
};

export const PANDA_SDK_PATH_FROM_SDK: string = './build-tools/ets2panda';
export const PANDA_STDLIB_PATH_FROM_SDK: string = './build-tools/ets2panda/lib';
export const SYSTEM_SDK_PATH_FROM_SDK: string = './';
export const KIT_CONFIGS_PATH_FROM_SDK: string = '../dynamic/build-tools/ets-loader/kit_configs';

export const DEFAULT_WORKER_NUMS: number = 3;

export const ETS_1_1 = 'dynamic';
export const ETS_1_1_INTEROP = 'dynamic-interop';

export const sdkConfigPrefix = 'ohos|system|kit|arkts';
export const NATIVE_MODULE: Set<string> = new Set(
    ['system.app', 'ohos.app', 'system.router', 'system.curves', 'ohos.curves', 'system.matrix4', 'ohos.matrix4']);

export const ARKTS_MODULE_NAME: string = 'arkts';

export const KITS: string = 'kits';
export const API: string = 'api';
export const ARKTS: string = 'arkts';
export const COMPONENT: string = 'component';

export const DYNAMIC_PREFIX: string = 'dynamic/';

export const CONTEXT_DATA_STORAGE_BUNDLE: string = '/data/storage/el1/bundle/';
export const DYNAMIC_ABC_FILE: string = 'modules.abc';
// Koala experimental variables
export const LIBARKTS_PATH_FROM_SDK: string = './build-tools/libarkts/lib/libarkts.js'
export const UI_PLUGIN_PATH_FROM_SDK: string = './build-tools/ui2abc/ui-plugin/lib/entry.js'
export const MEMO_PLUGIN_PATH_FROM_SDK: string = './build-tools/ui2abc/memo-plugin/lib/entry.js'


// Build control constants
export const MAX_PATH_LENGTH: number = 260;
// The maximum compatible SDK version that keeps the legacy dual-file dependency
// ohmurl map strategy; higher versions generate a single module-name-prefixed map
export const LEGACY_OHMURL_MAP_MAX_SDK_VERSION: number = 26;
export const ENABLE_CLUSTERS: boolean = true;
// Optimal number for each application should be selected manually right now
export const CLUSTER_FILES_THRESHOLD: number = 460;
// Default clustering method
export const DEFAULT_CLUSTERING_METHOD: CLUSTERING_METHOD = CLUSTERING_METHOD.BASELINE;
// Declaration cache is not fixed right now
export const ENABLE_DECL_FILE_CACHE: boolean = true;
// Synchronize execution on declaration generation.
export const ENABLE_DECLARATION_BARRIER: boolean = false;

// process root cluster firstly or not
export const ENABLE_DISPATCH_ROOT_CLUSTER_FIRST: boolean = true;

// enable stats recorder or not
export const ENABLE_STATS_RECORDER: boolean = false;