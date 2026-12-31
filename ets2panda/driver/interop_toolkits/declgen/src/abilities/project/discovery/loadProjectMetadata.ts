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

/*
 * The single modeling entry of the CLI: loadProjectMetadata() assembles the
 * full-fact ProjectMetadata of an ArkTS project. The struct types live in
 * projectMetadata.ts — the types-only contract layer this entry sits on top
 * of, importing nothing back (the import graph stays acyclic).
 *
 * Pipeline (architecture section of project.discovery.prompt.md): the project
 * manifests load first (bootstrap failures fail immediately), then every
 * in-project module loads its manifests in parallel, gets its target table and
 * its sources discovered; the declared dependencies resolve through the
 * oh_modules closure and collect the external modules with their sources;
 * the edges assemble and the model is validated and indexed. Per-module
 * problems aggregate into findings on one error; user-visible diagnostics are
 * the call site's job. Every model path is canonical: absolute, forward slashes.
 */

import * as path from 'node:path';

import * as common from '@interop-toolkits/common';

import { buildDependencyGraph } from './dependencies';
import { errorFilePath, errorMessage, ModelFindingsError } from './errors';
import type { ModelFinding } from './errors';
import { resolveProjectDependencies } from './externalModules';
import type { ProjectModuleInput } from './externalModules';
import { defaultManifestLoaders, OH_PACKAGE_FILE } from './manifests';
import type {
  AppJson,
  BuildProfile,
  BuildProfileModule,
  ManifestLoaders,
  ModuleBuildProfile,
  ModuleJson,
  OhPackage,
} from './manifests';
import type { ModuleMetadata, ProjectMetadata, SourceFile, TargetInfo } from '../model/projectMetadata';
import {
  aggregateModuleLanguage,
  discoverExternalSources,
  discoverInProjectSources,
  type DiscoveredSources,
} from './sources';
import { buildTargetTable, DEFAULT_TARGET } from './targets';

/** Canonical model form of a path: absolute, forward slashes (see common.fileUtils.normalizePath). */
const normalize = common.fileUtils.normalizePath;

/** Manifest-declared relative path: forward slashes, then resolved against the anchor. */
function resolveDeclaredPath(anchor: string, declared: string): string {
  return path.resolve(anchor, declared.replaceAll('\\', '/'));
}

/** Options of loadProjectMetadata. */
export interface LoadProjectMetadataOptions {
  /** The manifest loaders to use; defaults to the file loaders. Inject a bundle that already holds manifests instead of re-reading. */
  readonly loaders?: ManifestLoaders;
}

interface ProjectModulesResult {
  readonly modules: readonly ModuleMetadata[];
  readonly resolutionInputs: readonly ProjectModuleInput[];
  readonly sources: Map<string, readonly SourceFile[]>;
}

interface LoadedModuleManifests {
  readonly entry: BuildProfileModule;
  readonly moduleRoot: string;
  readonly ohPackage: OhPackage;
  readonly moduleBuildProfile: ModuleBuildProfile;
  readonly moduleJson: ModuleJson;
}

type LoadedModule = LoadedModuleManifests | undefined;

/**
 * The single modeling entry of the CLI: loads every manifest, builds the
 * target tables, discovers the sources of in-project and external modules,
 * resolves the dependency closure through oh_modules and assembles the
 * ProjectMetadata. `gen` and `add` share this entry.
 */
export async function loadProjectMetadata(
  rawProjectRoot: string,
  options?: LoadProjectMetadataOptions,
): Promise<ProjectMetadata> {
  const loaders = options?.loaders ?? defaultManifestLoaders;
  const projectRoot = normalize(rawProjectRoot);
  const { app, buildProfile } = await loadRootManifests(projectRoot, loaders);
  const findings: ModelFinding[] = [];
  const projectModules = await loadProjectModules(projectRoot, buildProfile, loaders, findings);
  const resolution = await resolveProjectDependencies(projectRoot, projectModules.resolutionInputs, loaders);
  findings.push(...resolution.findings);
  const externalModules = await loadExternalModules(resolution.externals, projectModules.sources);
  const all = [...projectModules.modules, ...externalModules];
  if (findings.length > 0) {
    throw new ModelFindingsError(findings);
  }
  return {
    projectRoot,
    app,
    buildProfile,
    modules: { all, byPackageName: new Map(all.map((module) => [module.packageName, module])) },
    dependencies: buildDependencyGraph(resolution.declarations),
    sources: projectModules.sources,
  };
}

async function loadRootManifests(
  projectRoot: string,
  loaders: ManifestLoaders,
): Promise<{ readonly app: AppJson; readonly buildProfile: BuildProfile }> {
  // Bootstrap failures stop before any module discovery starts.
  const app = await loaders.loadAppJson(projectRoot);
  const buildProfile = await loaders.loadProjectBuildProfile(projectRoot);
  return { app, buildProfile };
}

async function loadProjectModules(
  projectRoot: string,
  buildProfile: BuildProfile,
  loaders: ManifestLoaders,
  findings: ModelFinding[],
): Promise<ProjectModulesResult> {
  const loaded = await Promise.all(
    (buildProfile.modules ?? []).map((entry) => loadModuleManifests(projectRoot, entry, loaders, findings)),
  );
  const candidates: ProjectModuleCandidate[] = [];
  const acceptedPackageNames = new Map<string, string>();
  for (const module of loaded) {
    if (!isLoadedModule(module)) {
      continue;
    }
    const packageName = validPackageName(module, acceptedPackageNames, findings);
    if (packageName === undefined) {
      continue;
    }
    acceptedPackageNames.set(packageName, module.entry.name);
    const targets = buildTargetTable(module.moduleBuildProfile);
    candidates.push({ module, packageName, targets });
  }
  const discoveries = await Promise.all(
    candidates.map(({ module, targets }) =>
      discoverInProjectSources(module.moduleRoot, targets, module.ohPackage.main),
    ),
  );
  return assembleProjectModules(candidates, discoveries);
}

function assembleProjectModules(
  candidates: readonly ProjectModuleCandidate[],
  discoveries: readonly DiscoveredSources[],
): ProjectModulesResult {
  const modules: ModuleMetadata[] = [];
  const resolutionInputs: ProjectModuleInput[] = [];
  const sources = new Map<string, readonly SourceFile[]>();
  for (const [index, { module, packageName, targets }] of candidates.entries()) {
    const discovery = discoveries[index];
    if (discovery === undefined) {
      continue;
    }
    modules.push({
      name: module.entry.name,
      packageName,
      origin: 'project',
      type: module.moduleJson.module?.type,
      language: aggregateModuleLanguage(discovery.files),
      rootDir: module.moduleRoot,
      entryFile: discovery.entryFile,
      version: module.ohPackage.version,
      targets,
    });
    sources.set(packageName, discovery.files);
    resolutionInputs.push({ packageName, rootDir: module.moduleRoot, ohPackage: module.ohPackage });
  }
  return { modules, resolutionInputs, sources };
}

interface ProjectModuleCandidate {
  readonly module: NonNullable<LoadedModule>;
  readonly packageName: string;
  readonly targets: readonly TargetInfo[];
}

async function loadModuleManifests(
  projectRoot: string,
  entry: BuildProfileModule,
  loaders: ManifestLoaders,
  findings: ModelFinding[],
): Promise<LoadedModule> {
  const moduleRoot = normalize(resolveDeclaredPath(projectRoot, entry.srcPath));
  try {
    return {
      entry,
      moduleRoot,
      ohPackage: await loaders.loadOhPackage(moduleRoot),
      moduleBuildProfile: await loaders.loadModuleBuildProfile(moduleRoot),
      moduleJson: await loaders.loadModuleJson(moduleRoot),
    };
  } catch (err) {
    findings.push({
      message: `Module '${entry.name}' could not be loaded: ${errorMessage(err)}`,
      filePath: errorFilePath(err) ?? path.join(moduleRoot, OH_PACKAGE_FILE),
    });
    return undefined;
  }
}

function isLoadedModule(module: LoadedModule): module is NonNullable<LoadedModule> {
  return module !== undefined;
}

function validPackageName(
  module: NonNullable<LoadedModule>,
  acceptedPackageNames: ReadonlyMap<string, string>,
  findings: ModelFinding[],
): string | undefined {
  const packageName = module.ohPackage.name;
  if (packageName === undefined || packageName === '') {
    findings.push({
      message: `Module '${module.entry.name}' declares no package name: its oh-package.json5 must declare a 'name'.`,
      filePath: path.join(module.moduleRoot, OH_PACKAGE_FILE),
    });
    return undefined;
  }
  if (acceptedPackageNames.has(packageName)) {
    findings.push({
      message: `Duplicate package name '${packageName}': modules '${acceptedPackageNames.get(packageName)}' and '${module.entry.name}' declare the same oh-package name.`,
      filePath: path.join(module.moduleRoot, OH_PACKAGE_FILE),
    });
    return undefined;
  }
  return packageName;
}

async function loadExternalModules(
  externals: Awaited<ReturnType<typeof resolveProjectDependencies>>['externals'],
  sources: Map<string, readonly SourceFile[]>,
): Promise<readonly ModuleMetadata[]> {
  const discovered = await Promise.all(
    externals.map(async (external) => ({
      external,
      discovery: await discoverExternalSources(external.rootDir, external.ohPackage.main),
    })),
  );
  const modules: ModuleMetadata[] = [];
  for (const { external, discovery } of discovered) {
    const targets: readonly TargetInfo[] = [{ name: DEFAULT_TARGET, sourceRoots: ['.'], isTest: false }];
    modules.push({
      name: external.packageName,
      packageName: external.packageName,
      origin: 'external',
      type: external.moduleJson?.module?.type,
      language: aggregateModuleLanguage(discovery.files),
      rootDir: external.rootDir,
      entryFile: discovery.entryFile,
      version: external.ohPackage.version,
      targets,
    });
    sources.set(external.packageName, discovery.files);
  }
  return modules;
}
