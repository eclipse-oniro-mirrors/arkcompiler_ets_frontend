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
import type * as common from '@interop-toolkits/common';

import type { SdkLayout } from '../sdk/types';
import type { SourceFile, ProjectMetadata } from './projectMetadata';

/** A target's source files, bucketed by language. */
export interface SourceFileMap {
  /** Dynamic-language files (.ets/.ts), path → SourceFile. */
  dynamic: Map<string, SourceFile>;
  /** Static-language files (.ats), path → SourceFile. */
  static: Map<string, SourceFile>;
}

/** One target (variant) view of a module. */
export interface Target {
  /** Target name ("default", "vip", "ohosTest", ...). */
  name: string;
  /** Aggregated language of the target's sources. */
  language: common.fileUtils.Language;
  /** Whether this is the built-in test target (ohosTest). */
  isTest: boolean;
  /** Source root directories of this target (relative to module root, src/main fallback included). */
  sourceRoots: readonly string[];
  /** Source file collection of this target, bucketed by language. */
  sources: SourceFileMap;
}

/** An in-project module's runner view. */
export interface Module {
  /** oh-package.json5 `name` (package name, the model's identity key). */
  readonly packageName: string;
  /** build-profile.json5 modules[].name. */
  readonly moduleName?: string;
  /** module.json5 `module.type` (entry/feature/har/shared). */
  readonly moduleType?: string;
  /** Module root directory (absolute). */
  readonly modulePath: string;
  /** oh-package `main` resolved to an absolute path; undefined when empty. */
  readonly entryFile: string | undefined;
  /** oh-package dependencies keys (declared names, may contain aliases). */
  readonly dependencies?: readonly string[];
  /** ABC path of a bytecode HAR module. */
  readonly abcPath?: string;
  /** Whether this is a bytecode HAR. */
  readonly byteCodeHar?: boolean;
  /** bundleType (used by shared-type modules). */
  readonly bundleType?: string;
  /** bundleName. */
  readonly bundleName?: string;
  /** oh-package `version`. */
  readonly packageVersion?: string;
  /** Alias → original package name mapping (used by arktsconfig generation). */
  readonly originalPackageNameMap?: Readonly<Record<string, string>>;
  /** Interop static entry files (from the module's interop config). */
  readonly staticInteropFiles?: readonly string[];
  /** Interop dynamic entry files (from the module's interop config). */
  readonly dynamicInteropFiles?: readonly string[];
  /** Interop configuration file path (module-level). */
  readonly interopConfigPath?: string;
  /** Static declaration v1 output path (used by the static executor). */
  readonly declgenV1OutPath?: string;
  /** Declaration v2 output root (the .d.ets output path is derived from it). */
  readonly declgenV2OutPath?: string;
  /** Whether this is a native module. */
  readonly isNative?: boolean;
  /** This module's target table: target name → Target. */
  readonly targets: Map<string, Target>;
}

/** One SDK alias item (consumed by DynamicDeclgenAdapter). */
export interface AliasItem {
  readonly originalAPIName: string;
  readonly isStatic: boolean;
}

/** SDK alias map: package name → API name → alias item. */
export type SdkAliasMap = Record<string, Record<string, AliasItem>>;

/** The runner's complete configuration (replaces the legacy BuildConfig). */
export interface RunnerConfig {
  /** Project root directory (absolute). */
  projectRoot: string;
  /** Cache root directory (`<projectRoot>/build/.declgen/`). */
  cachePath: string;
  /** The selected SDK layout (effective product's SDK selection result). */
  sdk: SdkLayout;
  /** Full project model (all facts, including every product/target). */
  projectMetadata: ProjectMetadata;
  /** In-project module table: packageName → Module (the runner's primary index). */
  modules: Map<string, Module>;
  /** SDK alias map (consumed by DynamicDeclgenAdapter). */
  sdkAliasMap: SdkAliasMap;
}
