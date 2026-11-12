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

import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import * as common from '@interop-toolkits/common';
import * as ts from 'ohos-typescript';

import type { GenerationPlan } from '../../shared/generationPlan';
import type * as projectAbility from '../project';
import * as artifactManagement from '../artifact-management';
import type * as cacheManagement from '../cache-management';
import { readTsCompilerOptions } from '../../shared/readTsCompilerOptions';

export type CompilerConfigInput = Pick<GenerationPlan, 'projectMetadata' | 'sdk' | 'entryModules'>;

export interface CompilerConfigPaths {
  readonly arktsconfigPath: string;
  readonly tsconfigPath: string;
}

export interface TargetCompilerConfigs {
  readonly paths: CompilerConfigPaths;
  readonly arktsconfig: common.arktsconfig.ArkTSConfig;
  readonly tsconfig: { readonly compilerOptions: ts.CompilerOptions };
}

/** Reads SDK defaults without creating or modifying target files. */
export async function buildTargetCompilerConfigs(
  plan: CompilerConfigInput,
  targetLayout: cacheManagement.TargetCacheLayout,
): Promise<TargetCompilerConfigs> {
  const paths = {
    arktsconfigPath: path.join(targetLayout.root, 'arktsconfig.json'),
    tsconfigPath: path.join(targetLayout.root, 'tsconfig.json'),
  };
  const arktsconfig = await buildArktsconfig(plan, targetLayout);
  const defaultTsconfigPath = path.join(plan.sdk.layout.buildTools.dynamic, 'ets-loader', 'tsconfig.json');
  const compilerOptions = loadTsCompilerOptions(defaultTsconfigPath);
  compilerOptions.baseUrl = plan.projectMetadata.projectRoot;
  compilerOptions.paths = createTargetPaths(plan, targetLayout.targetName, compilerOptions.paths);
  return { paths, arktsconfig, tsconfig: { compilerOptions } };
}

export async function writeTargetCompilerConfigs({
  paths,
  arktsconfig,
  tsconfig,
}: TargetCompilerConfigs): Promise<void> {
  await fs.mkdir(path.dirname(paths.arktsconfigPath), { recursive: true });
  await fs.writeFile(paths.arktsconfigPath, JSON.stringify(arktsconfig, null, 2), 'utf8');
  await fs.writeFile(paths.tsconfigPath, `${JSON.stringify(tsconfig, null, 2)}\n`, 'utf8');
}

/** Maps each package to its selected target roots, preserving the SDK's other path rules. */
function createTargetPaths(
  plan: CompilerConfigInput,
  targetName: string,
  defaultPaths: ts.MapLike<string[]> | undefined,
): Record<string, string[]> {
  const paths: Record<string, string[]> = { ...defaultPaths, '*': ['*'] };
  for (const module of plan.projectMetadata.modules.all) {
    const target = selectTarget(module, targetName);
    paths[`${module.packageName}/*`] = target.sourceRoots.map((root) =>
      toUnixPath(path.join(path.relative(plan.projectMetadata.projectRoot, module.rootDir), root, '*')),
    );
  }
  return paths;
}

/** Loads the SDK's dynamic compiler defaults and applies declgen's required overrides. */
export function loadTsCompilerOptions(tsconfigPath: string): ts.CompilerOptions {
  const compilerOptions = readTsCompilerOptions(tsconfigPath);
  Object.assign(compilerOptions, {
    emitNodeModulesFiles: true,
    importsNotUsedAsValues: ts.ImportsNotUsedAsValues.Preserve,
    module: ts.ModuleKind.CommonJS,
    moduleResolution: ts.ModuleResolutionKind.NodeJs,
    noEmit: true,
    packageManagerType: 'ohpm',
    allowJs: true,
    allowSyntheticDefaultImports: true,
    esModuleInterop: true,
    noImplicitAny: false,
    noUnusedLocals: false,
    noUnusedParameters: false,
    experimentalDecorators: true,
    resolveJsonModule: true,
    skipLibCheck: true,
    sourceMap: true,
    target: 8,
    types: [],
    typeRoots: [],
    lib: ['lib.es2021.d.ts'],
    alwaysStrict: true,
    checkJs: false,
    maxFlowDepth: 2000,
    etsAnnotationsEnable: false,
    etsLoaderPath: path.dirname(tsconfigPath),
    needDoArkTsLinter: true,
    isCompatibleVersion: false,
    skipTscOhModuleCheck: false,
    skipArkTSStaticBlocksCheck: false,
    incremental: true,
    tsImportSendableEnable: false,
    skipPathsInKeyForCompilationSettings: true,
  });
  if (compilerOptions.ets !== undefined) {
    compilerOptions.ets.customComponent = undefined;
  }
  return compilerOptions;
}

function buildArktsconfig(
  plan: CompilerConfigInput,
  targetLayout: cacheManagement.TargetCacheLayout,
): Promise<common.arktsconfig.ArkTSConfig> {
  const model = plan.projectMetadata;
  const mainModule = selectMainModule(plan);
  const modules = model.modules.all.map((module) => createModuleInput(module, model, targetLayout.targetName));
  const interopContexts = new Map(
    model.modules.all.map((module) => [module.packageName, createDynamicInteropContext(module, model, targetLayout)]),
  );
  const sourceContext = common.arktsconfig.createArkTSConfigSourceContext({
    projectRootPath: model.projectRoot,
    cachePath: targetLayout.root,
    pandaSdkPath: path.join(plan.sdk.layout.buildTools.static, 'ets2panda'),
    packageName: mainModule.packageName,
    bundleName: model.app.app?.bundleName ?? '',
    ...(mainModule.type === undefined ? {} : { moduleType: mainModule.type }),
    dependentModuleList: modules,
    interopContexts,
    externalApiPaths: externalStaticApiPaths(plan),
    dynamicInteropSdkPaths: plan.sdk.layout.interopApis.dynamic,
  });
  const context = common.arktsconfig.createArkTSConfigContext(sourceContext);
  return common.arktsconfig.createDefaultArkTSConfigBuilder(context).build();
}

function externalStaticApiPaths(plan: CompilerConfigInput): string[] {
  const { ohos, hms } = plan.sdk.layout.roots.static;
  return [ohos, hms]
    .filter((root): root is string => root !== undefined && root !== '')
    .map((root) => path.join(root, 'api'));
}

function selectMainModule(plan: CompilerConfigInput): projectAbility.ModuleMetadata {
  const modules = plan.projectMetadata.modules;
  for (const packageName of plan.entryModules) {
    const module = modules.byPackageName.get(packageName);
    if (module?.origin === 'project') {
      return module;
    }
  }
  const main = modules.all.find((module) => module.origin === 'project');
  if (main === undefined) {
    throw new common.errors.InternalError('Cannot generate arktsconfig without an in-project module');
  }
  return main;
}

function createModuleInput(
  module: projectAbility.ModuleMetadata,
  model: projectAbility.ProjectMetadata,
  targetName: string,
): common.arktsconfig.ModuleInput {
  const target = selectTarget(module, targetName);
  return {
    packageName: module.packageName,
    moduleName: module.origin === 'project' ? module.name : undefined,
    moduleType: module.type,
    modulePath: module.rootDir,
    sourceRoots: target.sourceRoots,
    entryFile: module.entryFile ?? '',
    language: targetLanguage(model.sources.get(module.packageName) ?? [], target.name, module.language),
    dependencies: model.dependencies.edges.filter((edge) => edge.from === module.packageName).map((edge) => edge.to),
    packageVersion: module.version,
  };
}

function selectTarget(module: projectAbility.ModuleMetadata, targetName: string): projectAbility.TargetInfo {
  const selected = module.targets.find((target) => target.name === targetName);
  const fallback = module.targets.find((target) => target.name === 'default');
  const target = selected ?? fallback;
  if (target === undefined) {
    throw new common.errors.InternalError(`Module ${module.packageName} has no target '${targetName}' or 'default'`);
  }
  return target;
}

function targetLanguage(
  sources: readonly projectAbility.SourceFile[],
  targetName: string,
  fallback: common.fileUtils.Language,
): common.fileUtils.Language {
  const languages = new Set(
    sources.filter((source) => source.targets.includes(targetName)).map((source) => source.language),
  );
  if (languages.size === 0) {
    return fallback;
  }
  if (languages.size > 1) {
    return common.fileUtils.Language.HYBRID;
  }
  return sources.find((source) => source.targets.includes(targetName))?.language ?? fallback;
}

function createDynamicInteropContext(
  module: projectAbility.ModuleMetadata,
  model: projectAbility.ProjectMetadata,
  targetLayout: cacheManagement.TargetCacheLayout,
): common.arktsconfig.DynamicInteropContext {
  const target = selectTarget(module, targetLayout.targetName);
  const files: Record<string, common.arktsconfig.DynamicInteropFile> = {};
  const outputRoot = artifactManagement.declarationRoot(model.projectRoot, module.packageName);
  const sources = model.sources.get(module.packageName) ?? [];
  for (const source of sources) {
    if (source.language !== common.fileUtils.Language.DYNAMIC || !source.targets.includes(target.name)) {
      continue;
    }
    const projectFilePath = getRelativePath(source.path, module.rootDir);
    const normalizedFilePath = `${module.packageName}/${projectFilePath}`;
    files[projectFilePath] = {
      declPath: path.join(outputRoot, projectFilePath) + common.fileUtils.Extension.DATS,
      filePath: toUnixPath(source.path),
      ohmUrl: `@normalized:N&&&${normalizedFilePath}&`,
    };
  }
  return { packageName: module.packageName, files };
}

function getRelativePath(filePath: string, packagePath: string): string {
  const sourceFilePath = filePath.charCodeAt(0) === 0 ? filePath.slice(1) : filePath;
  const unixFilePath = toUnixPath(sourceFilePath);
  const sourcePath = unixFilePath.endsWith('.d.ets')
    ? unixFilePath.slice(0, -'.d.ets'.length)
    : unixFilePath.endsWith('.d.ts')
      ? unixFilePath.slice(0, -'.d.ts'.length)
      : unixFilePath.slice(0, unixFilePath.lastIndexOf('.'));
  return sourcePath.replace(`${toUnixPath(packagePath)}/`, '');
}

function toUnixPath(filePath: string): string {
  if (!/^win/.test(os.platform())) {
    return filePath;
  }
  return path.posix.join(...filePath.split(path.sep));
}
