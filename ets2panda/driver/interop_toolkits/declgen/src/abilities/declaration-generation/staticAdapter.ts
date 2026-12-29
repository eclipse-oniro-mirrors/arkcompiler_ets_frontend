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

import * as path from 'node:path';

import type { BuildConfig, ModuleConfig } from '../../engines/contracts/buildConfig';
import type * as declarationPlanning from '../declaration-planning';
import * as artifactManagement from '../artifact-management';
import type { ArtifactResult, TargetContext } from './index';

export async function generateStaticDeclarations(
  context: TargetContext,
  artifacts: readonly declarationPlanning.PlannedArtifact[],
): Promise<ArtifactResult[]> {
  const config = createTargetBuildConfig(context);
  const { StaticDeclgen } = await import('../../engines/static/declgen/declgen');
  const files = artifacts.map(({ sourcePath }) => sourcePath);
  await new StaticDeclgen(config, files, path.join(context.targetLayout.root, 'arktsconfig.json')).run();
  // The native runner does not report per-file writes or cache hits.
  return artifacts.map(({ outputPath }) => ({ outputPath, status: 'unknown' }));
}

/** Converts a target view to the engine's existing configuration contract. */
function createTargetBuildConfig(context: TargetContext): BuildConfig {
  const { sdk, projectMetadata, targetLayout } = context;
  const main = projectMetadata.modules.all.find((module) => module.origin === 'project');
  if (main === undefined) {
    throw new Error('Cannot generate declarations without an in-project module');
  }
  return {
    plugins: sdk.plugins.static,
    dynamicPlugins: sdk.plugins.dynamic,
    buildSdkPath: path.dirname(sdk.buildTools.static),
    buildDynamicSdkPath: sdk.buildTools.dynamic,
    buildMode: 'Release',
    buildType: 'BUILD',
    projectRootPath: projectMetadata.projectRoot,
    cachePath: targetLayout.staticDeclgen,
    compileSdkVersion: 0,
    compatibleSdkVersion: 0,
    bundleName: projectMetadata.app.app?.bundleName ?? '',
    moduleType: main.type,
    moduleName: main.name,
    packageName: main.packageName,
    dependentModuleList: createModuleConfigs(context),
    hasMainModule: true,
    modulePath: main.rootDir,
    byteCodeHar: false,
    declgenBridgeConfigPath: '',
    interopConfigPath: '',
    externalApiPaths: [...sdk.apis.static, ...sdk.apis.dynamic],
    sdkPaths: {
      staticSdkPaths: sdk.apis.static,
      dynamicSdkPaths: sdk.apis.dynamic,
      staticInteropSdkPaths: sdk.interopApis.static,
      dynamicInteropSdkPaths: sdk.interopApis.dynamic,
    },
    pandaSdkPath: path.join(sdk.buildTools.static, 'ets2panda'),
    sdkAliasMap: {},
  };
}

function createModuleConfigs({ projectMetadata, targetLayout }: TargetContext): ModuleConfig[] {
  return projectMetadata.modules.all.map((module) => {
    const target =
      module.targets.find((candidate) => candidate.name === targetLayout.targetName) ??
      module.targets.find((candidate) => candidate.name === 'default');
    const sources = projectMetadata.sources.get(module.packageName) ?? [];
    const outputRoot = artifactManagement.declarationRoot(projectMetadata.projectRoot, module.packageName);
    return {
      packageName: module.packageName,
      moduleName: module.origin === 'project' ? module.name : module.packageName,
      moduleType: module.type,
      modulePath: module.rootDir,
      sourceRoots: target?.sourceRoots ?? [],
      entryFile: module.entryFile ?? '',
      language: module.language,
      dependencies: projectMetadata.dependencies.edges
        .filter((edge) => edge.from === module.packageName)
        .map((edge) => edge.to),
      packageVersion: module.version,
      declgenV1OutPath: outputRoot,
      declgenV2OutPath: outputRoot,
      staticFiles: sources.filter((source) => source.language === '1.2').map((source) => source.path),
      dynamicFiles: sources.filter((source) => source.language === '1.1').map((source) => source.path),
    };
  });
}
