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

/** Public project-discovery and model API for other business modules. */
export { loadProjectMetadata } from './discovery/loadProjectMetadata';
export type { LoadProjectMetadataOptions } from './discovery/loadProjectMetadata';
export type {
  DependencyGraph,
  DependencyEdge,
  ModuleMetadata,
  Modules,
  ProjectMetadata,
  SourceFile,
  TargetInfo,
} from './model/projectMetadata';
export { ModelFindingsError, findingFromError } from './discovery/errors';
export type { ModelFinding } from './discovery/errors';
export { AppJsonLoadError, BuildProfileLoadError } from './discovery/manifests';
export type { SdkLayout } from './sdk/types';

export { ConfigRuleError } from './errors';
export {
  resolveModuleName,
  resolveTargetNames,
  selectProjectSdk,
  validateProjectSelection,
  type ProjectSdk,
} from './projectSelection';
