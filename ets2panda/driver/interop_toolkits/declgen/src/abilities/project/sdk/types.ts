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

export enum ApiValType {
  NUM = 0,
  STRING = 1,
}

export interface ApiMeta {
  api: string;
  version: number;
  type: ApiValType;
  fullVersion: string;
  major: number;
  minor: number | undefined;
  patch: number | undefined;
}

export interface ProductApiMeta {
  compileSdkVersion: ApiMeta;
  compatibleSdkVersion: ApiMeta;
  targetSdkVersion: ApiMeta | undefined;
  originCompatibleSdkVersion: ApiMeta | number | undefined;
}

export enum RuntimeOS {
  HARMONYOS = 'HarmonyOS',
  OPENHARMONY = 'OpenHarmony',
}

export interface EtsPaths {
  hms?: string;
  ohos?: string;
}

export interface SdkComponentPaths {
  ets: string;
  js: string;
  native: string;
  toolchains: string;
  previewer: string;
}

export interface ApiPaths {
  static: string[];
  dynamic: string[];
}

export interface PluginPaths {
  static: Record<string, string>;
  dynamic: Record<string, string>;
}

export interface BuildToolPaths {
  static: string;
  dynamic: string;
}

export interface SdkLayout {
  /** Selected language roots for each SDK side, after applying new-layout preference and legacy fallback. */
  roots: {
    static: EtsPaths;
    dynamic: EtsPaths;
  };
  apis: ApiPaths;
  interopApis: ApiPaths;
  plugins: PluginPaths;
  buildTools: BuildToolPaths;
}
