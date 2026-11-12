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

import * as common from '@interop-toolkits/common';

import * as artifactManagement from '../artifact-management';
import type * as projectAbility from '../project';
import type { AnalysisInput } from './index';

/** Builds source/package ownership and SDK metadata for declaration generation. */
export function createTargetFileManager(plan: AnalysisInput): common.fileManager.FileManager {
  return sourceIndexBuilder(plan.projectMetadata)
    .addDynamicSdkPaths(plan.sdk.layout.apis.dynamic)
    .addStaticSdkPaths(plan.sdk.layout.apis.static)
    .addDynamicInteropSdkPaths(plan.sdk.layout.interopApis.dynamic)
    .addStaticInteropSdkPaths(plan.sdk.layout.interopApis.static)
    .build();
}

/** Planning only needs module ownership, not an SDK directory scan. */
export function createSourceIndex(project: projectAbility.ProjectMetadata): common.fileManager.FileManager {
  return sourceIndexBuilder(project).build();
}

function sourceIndexBuilder(project: projectAbility.ProjectMetadata): common.fileManager.FileManagerBuilder {
  const modules = project.modules.all.map((module) => {
    const sources = project.sources.get(module.packageName) ?? [];
    const outputRoot = artifactManagement.declarationRoot(project.projectRoot, module.packageName);
    return {
      packageName: module.packageName,
      moduleName: module.origin === 'project' ? module.name : module.packageName,
      modulePath: module.rootDir,
      language: module.language,
      packageVersion: module.version,
      declgenV1OutPath: outputRoot,
      declgenV2OutPath: outputRoot,
      staticFiles: sources
        .filter((source) => source.language === common.fileUtils.Language.STATIC)
        .map((source) => source.path),
      dynamicFiles: sources
        .filter((source) => source.language === common.fileUtils.Language.DYNAMIC)
        .map((source) => source.path),
    };
  });
  return new common.fileManager.FileManagerBuilder().addModuleList(modules);
}
