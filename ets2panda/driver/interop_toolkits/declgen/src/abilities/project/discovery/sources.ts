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
 * Source discovery.
 *
 * In-project modules: the files under every target-table source root, plus the
 * closed set of four module-root named files, each attributed to the targets
 * whose roots contain it (named files belong to all non-test targets), plus the
 * oh-package `main` entry marking. External packages: a whole-package scan
 * attributed to the implicit default target. Hidden directories are skipped.
 *
 * File language is decided by suffix for .ats (and .d.ats), and by the first
 * source directive for .ets/.ts (and their .d.* variants): 'use static' means
 * static, anything else dynamic; .js is not collected. Module language is
 * aggregated from the file languages (no sources → dynamic).
 * Discovered paths are canonical: absolute, forward slashes.
 */

import { promises as fs } from 'node:fs';
import * as path from 'node:path';

import * as common from '@interop-toolkits/common';

import type { SourceFile, TargetInfo } from '../model/projectMetadata';
import { DEFAULT_TARGET } from './targets';

/** The closed set of module-root named files collected outside the source roots. */
export const MODULE_ROOT_NAMED_FILES: readonly string[] = [
  'BuildProfile.ets',
  'Index.ets',
  'BuildProfile.ats',
  'Index.ats',
];

/** Source discovery result of one module. */
export interface DiscoveredSources {
  /** Every collected source file, sorted by path. */
  readonly files: readonly SourceFile[];
  /**
   * The oh-package `main` resolved against the module root; undefined when
   * main is empty/absent or the file does not exist.
   */
  readonly entryFile: string | undefined;
}

/** Canonical model form of a path: absolute, forward slashes (see common.fileUtils.normalizePath). */
const normalize = common.fileUtils.normalizePath;

/**
 * Discovers the sources of an in-project module: the files under the target
 * table's source roots, the four module-root named files and the entry.
 */
export async function discoverInProjectSources(
  moduleRoot: string,
  targets: readonly TargetInfo[],
  main: string | undefined,
): Promise<DiscoveredSources> {
  const fileTargets = await collectSourceRoots(moduleRoot, targets);
  attributeTargets(fileTargets, moduleRoot, targets);
  const allTargetNames = targets.map((target) => target.name);
  const nonTestTargetNames = targets.filter((target) => !target.isTest).map((target) => target.name);
  await collectNamedFiles(fileTargets, moduleRoot, nonTestTargetNames);
  return finishDiscovery(fileTargets, moduleRoot, main, allTargetNames);
}

/** Collects every source root once, even when several targets share it. */
async function collectSourceRoots(
  moduleRoot: string,
  targets: readonly TargetInfo[],
): Promise<Map<string, Set<string>>> {
  const fileTargets = new Map<string, Set<string>>();
  const roots = new Set(targets.flatMap((target) => target.sourceRoots));
  const filesByRoot = await Promise.all([...roots].map((root) => walkFiles(joinRoot(moduleRoot, root))));
  for (const files of filesByRoot) {
    for (const filePath of files) {
      if (isSourceFile(filePath)) {
        fileTargets.set(filePath, fileTargets.get(filePath) ?? new Set<string>());
      }
    }
  }
  return fileTargets;
}

/** Attributes each collected file to all targets whose roots contain it. */
function attributeTargets(
  fileTargets: Map<string, Set<string>>,
  moduleRoot: string,
  targets: readonly TargetInfo[],
): void {
  for (const [filePath, names] of fileTargets) {
    const owningTargets = targets.filter((target) =>
      target.sourceRoots.some((root) => contains(joinRoot(moduleRoot, root), filePath)),
    );
    for (const target of owningTargets) {
      names.add(target.name);
    }
  }
}

/** Adds the module-root named files to every non-test target. */
async function collectNamedFiles(
  fileTargets: Map<string, Set<string>>,
  moduleRoot: string,
  nonTestTargetNames: readonly string[],
): Promise<void> {
  for (const namedFile of MODULE_ROOT_NAMED_FILES) {
    const filePath = normalize(path.join(moduleRoot, namedFile));
    if (!isSourceFile(filePath) || !(await isFile(filePath))) {
      continue;
    }
    const names = fileTargets.get(filePath) ?? new Set<string>();
    fileTargets.set(filePath, names);
    for (const name of nonTestTargetNames) {
      names.add(name);
    }
  }
}

/** Discovers the sources of an installed external package: a whole-package scan. */
export async function discoverExternalSources(
  packageRoot: string,
  main: string | undefined,
): Promise<DiscoveredSources> {
  const fileTargets = new Map<string, Set<string>>();
  for (const filePath of await walkFiles(packageRoot)) {
    if (isSourceFile(filePath)) {
      fileTargets.set(filePath, new Set<string>([DEFAULT_TARGET]));
    }
  }
  return finishDiscovery(fileTargets, packageRoot, main, [DEFAULT_TARGET]);
}

/**
 * Aggregates the module language from the file languages: all-static → static,
 * all-dynamic → dynamic, mixed → hybrid, no sources → dynamic (the model
 * default).
 */
export function aggregateModuleLanguage(files: readonly SourceFile[]): common.fileUtils.Language {
  let hasStatic = false;
  let hasDynamic = false;
  for (const file of files) {
    if (file.language === common.fileUtils.Language.STATIC) {
      hasStatic = true;
    } else {
      hasDynamic = true;
    }
  }
  if (hasStatic && hasDynamic) {
    return common.fileUtils.Language.HYBRID;
  }
  if (hasDynamic) {
    return common.fileUtils.Language.DYNAMIC;
  }
  if (hasStatic) {
    return common.fileUtils.Language.STATIC;
  }
  return common.fileUtils.Language.DYNAMIC;
}

/**
 * Marks the entry and materializes the sorted file list. The entry file is
 * added to the sources (attributed to every target) only when its suffix gives
 * it a language — an entry with an uncollected suffix (e.g. .js) is recorded
 * as entryFile but is not a collected source.
 */
async function finishDiscovery(
  fileTargets: Map<string, Set<string>>,
  moduleRoot: string,
  main: string | undefined,
  allTargetNames: readonly string[],
): Promise<DiscoveredSources> {
  const entryFile = await resolveEntryFile(fileTargets, moduleRoot, main, allTargetNames);
  const files: SourceFile[] = [];
  for (const [filePath, names] of fileTargets) {
    const language = await fileLanguage(filePath);
    if (language === undefined) {
      continue;
    }
    files.push({
      path: filePath,
      language,
      targets: [...names],
      isEntry: filePath === entryFile,
    });
  }
  files.sort((left, right) => comparePaths(left.path, right.path));
  return { files, entryFile };
}

async function resolveEntryFile(
  fileTargets: Map<string, Set<string>>,
  moduleRoot: string,
  main: string | undefined,
  allTargetNames: readonly string[],
): Promise<string | undefined> {
  if (main === undefined || main === '') {
    return undefined;
  }
  const candidate = normalize(path.resolve(moduleRoot, main.replaceAll('\\', '/')));
  if (!(await isFile(candidate))) {
    return undefined;
  }
  if (!fileTargets.has(candidate) && isSourceFile(candidate)) {
    fileTargets.set(candidate, new Set(allTargetNames));
  }
  return candidate;
}

/** The file's language by suffix and source directive; undefined for uncollected suffixes such as .js. */
async function fileLanguage(filePath: string): Promise<common.fileUtils.Language | undefined> {
  if (!isSourceFile(filePath)) {
    return undefined;
  }
  return common.fileUtils.getLanguage(filePath);
}

/** Whether the suffix belongs to a source file collected by the project model. */
function isSourceFile(filePath: string): boolean {
  return filePath.endsWith('.ats') || filePath.endsWith('.ets') || filePath.endsWith('.ts');
}

/** True when filePath is inside directory (not equal to it). */
function contains(directory: string, filePath: string): boolean {
  return filePath.startsWith(directory.endsWith('/') ? directory : `${directory}/`);
}

/** Joins a module-root-relative root onto the module root in canonical form. */
function joinRoot(moduleRoot: string, root: string): string {
  return normalize(path.join(moduleRoot, root));
}

async function isFile(filePath: string): Promise<boolean> {
  try {
    return (await fs.stat(filePath)).isFile();
  } catch {
    return false;
  }
}

/**
 * Walks a directory recursively and resolves to every non-hidden file under
 * it, in no particular order. Unreadable or missing directories resolve to no
 * files — the model records what is on disk, nothing more.
 */
async function walkFiles(directory: string): Promise<string[]> {
  const files: string[] = [];
  await walk(directory, files);
  return files;
}

async function walk(directory: string, files: string[]): Promise<void> {
  let entries;
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) {
      continue;
    }
    const entryPath = normalize(path.join(directory, entry.name));
    if (entry.isDirectory()) {
      await walk(entryPath, files);
    } else if (entry.isFile() || entry.isSymbolicLink()) {
      files.push(entryPath);
    }
  }
}

function comparePaths(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
