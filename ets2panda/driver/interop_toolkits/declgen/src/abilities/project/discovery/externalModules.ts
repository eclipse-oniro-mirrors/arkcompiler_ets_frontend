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
 * Dependency-name resolution and the oh_modules closure
 * (project.discovery.prompt.md, externalModules stage).
 *
 * Every declared dependency of every module resolves through one order: ① an
 * in-project module with the same package name wins (it shadows same-named
 * installed packages); ② a dot-form scoped name (@ohos.worker, @kit.x,
 * @hms.x) is an SDK namespace leaf, recorded by name only; ③ an installed
 * package, searched in oh_modules by walking up from the depending module's
 * directory to the project root, both included. Module-level oh_modules
 * entries symlink to the root installation, so link and target realpath to
 * the same instance and collect once; a name that still reaches two distinct
 * instances after realpath dedup is a finding (v1 does not model multi-version
 * coexistence).
 *
 * The closure is demand-driven: resolving a dependency collects its external
 * module, whose own dependencies are then resolved the same way (cycle-safe,
 * devDependencies never build edges, self-references are silently ignored).
 * All dependencies must be installed before declgen runs: an unresolvable
 * dependency is a finding, never a silent skip.
 */

import { promises as fs } from 'node:fs';
import * as path from 'node:path';

import * as common from '@interop-toolkits/common';

import { findingFromError } from './errors';
import type { ModelFinding } from './errors';
import type { ManifestLoaders, ModuleJson, OhPackage } from './manifests';
import { OH_PACKAGE_FILE } from './manifests';
import type { DependencyVocabulary } from '../model/projectMetadata';

/** A module whose declared dependencies are resolved: in-project or external. */
interface ResolvingModule {
  readonly packageName: string;
  /** The directory the package is at in the project tree; external modules resolve from where they were found. */
  readonly dir: string;
  readonly ohPackage: OhPackage;
}

/** A module taking part in dependency resolution. */
export interface ProjectModuleInput {
  readonly packageName: string;
  readonly rootDir: string;
  readonly ohPackage: OhPackage;
}

/** Where a declared dependency resolved to. */
export type ResolutionTarget =
  | { readonly kind: 'project'; readonly packageName: string }
  | { readonly kind: 'external'; readonly packageName: string }
  | { readonly kind: 'sdk' };

/** One declared dependency, resolved. */
export interface ResolvedDeclaration {
  /** The depending module's package name. */
  readonly from: string;
  /** The dependency name as declared. */
  readonly name: string;
  /** The vocabulary the dependency is declared in. */
  readonly vocabulary: DependencyVocabulary;
  readonly target: ResolutionTarget;
}

/** An external module discovered by the closure. */
export interface DiscoveredExternalModule {
  /** The installed package directory: the resolved real path, symlinks followed. */
  readonly rootDir: string;
  /** The package's own name: the installed manifest's `name`, falling back to the dependency name that resolved here. */
  readonly packageName: string;
  readonly ohPackage: OhPackage;
  readonly moduleJson: ModuleJson | undefined;
}

/** The closure result: external modules, resolved declarations, findings. */
export interface DependencyResolution {
  readonly externals: readonly DiscoveredExternalModule[];
  readonly declarations: readonly ResolvedDeclaration[];
  readonly findings: readonly ModelFinding[];
}

/** Resolves the declared dependencies of every in-project module and the external closure they pull in. */
export async function resolveProjectDependencies(
  projectRoot: string,
  projectModules: readonly ProjectModuleInput[],
  loaders: ManifestLoaders,
): Promise<DependencyResolution> {
  const context: ResolutionContext = {
    projectRoot,
    projectPackageNames: new Set(projectModules.map((module) => module.packageName)),
    externalsByPath: new Map(),
    externalsByName: new Map(),
    findings: [],
    declarations: [],
    loaders,
  };
  const queue: ResolvingModule[] = projectModules.map((module) => ({
    packageName: module.packageName,
    dir: module.rootDir,
    ohPackage: module.ohPackage,
  }));

  await resolveDependencyQueue(queue, context);
  return {
    externals: [...context.externalsByName.values()],
    declarations: context.declarations,
    findings: context.findings,
  };
}

async function resolveDependencyQueue(queue: ResolvingModule[], context: ResolutionContext): Promise<void> {
  const processed = new Set<string>();
  while (queue.length > 0) {
    const module = queue.shift()!;
    if (processed.has(module.packageName)) {
      continue;
    }
    processed.add(module.packageName);
    await resolveModuleDependencies(module, queue, context);
  }
}

async function resolveModuleDependencies(
  module: ResolvingModule,
  queue: ResolvingModule[],
  context: ResolutionContext,
): Promise<void> {
  const manifestPath = path.join(module.dir, OH_PACKAGE_FILE);
  for (const vocabulary of ['dependencies', 'dynamicDependencies'] as const) {
    await resolveVocabularyDependencies(module, vocabulary, manifestPath, queue, context);
  }
}

async function resolveVocabularyDependencies(
  module: ResolvingModule,
  vocabulary: DependencyVocabulary,
  manifestPath: string,
  queue: ResolvingModule[],
  context: ResolutionContext,
): Promise<void> {
  const dependencies = module.ohPackage[vocabulary];
  if (dependencies === undefined) {
    return;
  }
  for (const name of Object.keys(dependencies)) {
    if (name === module.packageName) {
      continue; // self-reference: silently ignored
    }
    const external = await resolveDependency(module, name, vocabulary, manifestPath, context);
    if (external === undefined) {
      continue;
    }
    queue.push(external.module);
    context.declarations.push(external.declaration);
  }
}

interface ResolutionContext {
  readonly projectRoot: string;
  readonly projectPackageNames: ReadonlySet<string>;
  readonly externalsByPath: Map<string, DiscoveredExternalModule>;
  readonly externalsByName: Map<string, DiscoveredExternalModule>;
  readonly findings: ModelFinding[];
  readonly declarations: ResolvedDeclaration[];
  readonly loaders: ManifestLoaders;
}

async function resolveDependency(
  module: ResolvingModule,
  name: string,
  vocabulary: DependencyVocabulary,
  manifestPath: string,
  context: ResolutionContext,
): Promise<{ module: ResolvingModule; declaration: ResolvedDeclaration } | undefined> {
  const knownTarget = resolveKnownDependency(name, context);
  if (knownTarget !== undefined) {
    context.declarations.push({ from: module.packageName, name, vocabulary, target: knownTarget });
    return undefined;
  }
  const foundDir = await resolveOhModulesDir(module.dir, context.projectRoot, name);
  if (foundDir === undefined) {
    context.findings.push(missingDependencyFinding(module, name, manifestPath, context.projectRoot));
    return undefined;
  }
  const external = await findOrCreateExternal(
    foundDir,
    name,
    context.projectPackageNames,
    context.externalsByPath,
    context.externalsByName,
    context.findings,
    context.loaders,
  );
  if (external === undefined) {
    return undefined;
  }
  return {
    module: { packageName: external.packageName, dir: foundDir, ohPackage: external.ohPackage },
    declaration: {
      from: module.packageName,
      name,
      vocabulary,
      target: { kind: 'external', packageName: external.packageName },
    },
  };
}

function resolveKnownDependency(name: string, context: ResolutionContext): ResolutionTarget | undefined {
  if (context.projectPackageNames.has(name)) {
    return { kind: 'project', packageName: name };
  }
  if (isSdkNamespaceName(name)) {
    return { kind: 'sdk' };
  }
  return undefined;
}

function missingDependencyFinding(
  module: ResolvingModule,
  name: string,
  manifestPath: string,
  projectRoot: string,
): ModelFinding {
  return {
    message:
      `Dependency '${name}' of module '${module.packageName}' is not installed: no ` +
      `'oh_modules/${name}' exists from '${module.dir}' up to '${projectRoot}'. ` +
      `All dependencies must be installed before running declgen.`,
    filePath: manifestPath,
  };
}

/** Looks the found directory up by real path, or loads it as a newly discovered external module. */
async function findOrCreateExternal(
  foundDir: string,
  declaredName: string,
  projectPackageNames: ReadonlySet<string>,
  externalsByPath: Map<string, DiscoveredExternalModule>,
  externalsByName: Map<string, DiscoveredExternalModule>,
  findings: ModelFinding[],
  loaders: ManifestLoaders,
): Promise<DiscoveredExternalModule | undefined> {
  let rootDir = foundDir;
  try {
    rootDir = common.fileUtils.normalizePath(await fs.realpath(foundDir));
  } catch {
    // The stat in resolveOhModulesDir already succeeded; keep the found path.
    rootDir = common.fileUtils.normalizePath(foundDir);
  }
  const existing = externalsByPath.get(rootDir);
  if (existing !== undefined) {
    return existing;
  }
  let ohPackage: OhPackage;
  try {
    ohPackage = await loaders.loadOhPackage(rootDir);
  } catch (err) {
    findings.push(findingFromError(err));
    return undefined;
  }
  return registerExternal(
    rootDir,
    declaredName,
    ohPackage,
    projectPackageNames,
    externalsByPath,
    externalsByName,
    findings,
    loaders,
  );
}

async function registerExternal(
  rootDir: string,
  declaredName: string,
  ohPackage: OhPackage,
  projectPackageNames: ReadonlySet<string>,
  externalsByPath: Map<string, DiscoveredExternalModule>,
  externalsByName: Map<string, DiscoveredExternalModule>,
  findings: ModelFinding[],
  loaders: ManifestLoaders,
): Promise<DiscoveredExternalModule | undefined> {
  const packageName = ohPackage.name ?? declaredName;
  if (projectPackageNames.has(packageName)) {
    findings.push({
      message:
        `Installed package '${rootDir}' declares the name '${packageName}' of an in-project module; ` +
        `a project package shadows its installed namesakes, so the package cannot be collected.`,
      filePath: path.join(rootDir, OH_PACKAGE_FILE),
    });
    return undefined;
  }
  const byName = externalsByName.get(packageName);
  if (byName !== undefined) {
    findings.push({
      message:
        `Package name '${packageName}' reaches two installed instances ('${byName.rootDir}' and ` +
        `'${rootDir}'); multi-version coexistence is not supported by the project model.`,
      filePath: path.join(rootDir, OH_PACKAGE_FILE),
    });
    return undefined;
  }

  const external: DiscoveredExternalModule = {
    rootDir,
    packageName,
    ohPackage,
    moduleJson: await loaders.loadModuleJsonIfExists(rootDir),
  };
  externalsByPath.set(rootDir, external);
  externalsByName.set(packageName, external);
  return external;
}

/**
 * Searches the oh_modules directory of a dependency name, walking up from the
 * depending module's directory to the project root, both included. Resolves
 * to the found directory (the link, not its target — nested dependencies
 * resolve from where the package is linked in the project tree), or to
 * undefined when no level of the tree installs the name.
 */
async function resolveOhModulesDir(fromDir: string, projectRoot: string, name: string): Promise<string | undefined> {
  let dir = fromDir;
  for (;;) {
    const candidate = path.join(dir, 'oh_modules', name);
    if (await isDirectory(candidate)) {
      return candidate;
    }
    if (dir === projectRoot || dir === path.dirname(dir)) {
      return undefined;
    }
    dir = path.dirname(dir);
  }
}

/**
 * True for dot-form scoped names (`@ohos.worker`, `@kit.ArkUI`, `@hms.x`):
 * SDK namespaces, resolved by the SDK and never through oh_modules. Slash-form
 * names (`@ohos/hypium`) are regular package names.
 */
export function isSdkNamespaceName(name: string): boolean {
  return /^@[^/]+\.[^/]+$/.test(name);
}

async function isDirectory(dirPath: string): Promise<boolean> {
  try {
    return (await fs.stat(dirPath)).isDirectory();
  } catch {
    return false;
  }
}
