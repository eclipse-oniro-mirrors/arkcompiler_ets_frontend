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
import * as common from '@interop-toolkits/common';
import { SentinelNotConfiguredError } from '../../errors';
import type * as dependencyResolver from 'dependency-resolver';
import type { Context } from '../context';
import {
  DEPENDENCY_GRAPH_ARTIFACT,
  INTEROP_CLOSURES_ARTIFACT,
  INTEROP_ENTRY_FILES_ARTIFACT,
  type InteropClosures,
  type InteropEntryFiles,
} from './stageArtifacts';

export function createComputeInteropClosureStage(): common.framework.pipeline.ProvidedStage<
  Context,
  readonly [typeof INTEROP_ENTRY_FILES_ARTIFACT, typeof DEPENDENCY_GRAPH_ARTIFACT],
  typeof INTEROP_CLOSURES_ARTIFACT
> {
  return common.framework.pipeline.Stage.start<Context>('compute-interop-closure')
    .requires(INTEROP_ENTRY_FILES_ARTIFACT, DEPENDENCY_GRAPH_ARTIFACT)
    .use('compute-interop-closure', {
      inputs: [],
      run: (scope): InteropClosures => {
        const entryFiles = scope.get(INTEROP_ENTRY_FILES_ARTIFACT);
        const dependencyGraph = scope.get(DEPENDENCY_GRAPH_ARTIFACT);
        const exemptedSentinels = validateSentinels(scope.context, entryFiles, dependencyGraph);
        const staticClosure = getDeclgenInputClosure(
          entryFiles.staticEntryFiles,
          dependencyGraph,
          scope.context.fileManager,
        );
        const dynamicClosure = getDeclgenInputClosure(
          entryFiles.dynamicEntryFiles,
          dependencyGraph,
          scope.context.fileManager,
        );
        extendClosuresWithExemptedSentinels(
          exemptedSentinels,
          staticClosure,
          dynamicClosure,
          dependencyGraph,
          scope.context.fileManager,
        );
        return { staticClosure, dynamicClosure };
      },
    })
    .provides(INTEROP_CLOSURES_ARTIFACT, {
      build: (_scope, outputs): InteropClosures => outputs['compute-interop-closure'],
    });
}

function validateSentinels(
  context: Context,
  entryFiles: InteropEntryFiles,
  dependencyGraph: dependencyResolver.DependencyGraph,
): string[] {
  const unconfiguredEntries: { fileName: string; error: SentinelNotConfiguredError }[] = [];
  const exemptedSentinels: string[] = [];
  const bytecodePackages = collectBytecodePackages(context.buildConfig);
  for (const sentinel of dependencyGraph.getSentinels()) {
    if (
      !context.fileManager.isSourceFile(sentinel.fileName) ||
      entryFiles.staticEntryFiles.has(sentinel.fileName) ||
      entryFiles.dynamicEntryFiles.has(sentinel.fileName)
    ) {
      continue;
    }
    const fileMeta = context.fileManager.queryFileMeta(sentinel.fileName);
    if (fileMeta === undefined) {
      throw new common.errors.InternalError(`File meta for ${sentinel.fileName} is not found.`);
    }
    const moduleInfo = fileMeta.module;
    if (moduleInfo === undefined) {
      throw new common.errors.InternalError(`Module info for ${sentinel.fileName} is not found.`);
    }
    const language = fileMeta.language === common.fileUtils.Language.DYNAMIC ? 'Dynamic' : 'Static';
    const importerLanguage = language === 'Dynamic' ? 'static' : 'dynamic';
    const relativePath = path.relative(moduleInfo.modulePath, sentinel.fileName);
    const importers = collectImporters(context, sentinel, importerLanguage);
    if (
      bytecodePackages.has(moduleInfo.packageName) &&
      importers.every((importer) => isFileInBytecodeModule(context, bytecodePackages, importer))
    ) {
      exemptedSentinels.push(sentinel.fileName);
      continue;
    }
    unconfiguredEntries.push({
      fileName: sentinel.fileName,
      error: new SentinelNotConfiguredError({
        description: 'Failed to validate interop entries.',
        cause:
          `${language} file '${relativePath}' of package ${moduleInfo.packageName} ` +
          `is imported by some ${importerLanguage} files. ` +
          'But it is not configured as an interop entry.',
        solutions: [`Add it into the interop configuration.`],
        ...(importers.length > 0 ? { moreInfo: { 'imported by': formatImporters(importers) } } : {}),
      }),
    });
  }
  if (unconfiguredEntries.length > 0) {
    unconfiguredEntries.sort((left, right) => comparePath(left.fileName, right.fileName));
    throw new common.errors.AggregateUserError(unconfiguredEntries.map((entry) => entry.error));
  }
  return exemptedSentinels;
}

/**
 * Collects the importers of the opposite language that reference the sentinel.
 */
function collectImporters(
  context: Context,
  sentinel: dependencyResolver.DependencyNode,
  importerLanguage: 'static' | 'dynamic',
): string[] {
  return sentinel.dependants.filter((dependant) => isOfLanguage(context, dependant, importerLanguage)).sort();
}

/**
 * Packages of bytecode modules: bytecode HARs (byteCodeHar === true) and
 * bytecode HSPs (byteCodeHar === false with module type 'shared'), whose code
 * compiles to bytecode. The main module is classified through its own entry in
 * dependentModuleList. Interop confined to bytecode modules needs no interop
 * configuration.
 */
function collectBytecodePackages(buildConfig: Context['buildConfig']): Set<string> {
  return new Set(buildConfig.dependentModuleList.filter(isBytecodeModule).map((module) => module.packageName));
}

/** A bytecode HAR is flagged by byteCodeHar; a bytecode HSP is a 'shared' module with byteCodeHar explicitly false. */
function isBytecodeModule(module: { byteCodeHar?: boolean; moduleType?: string }): boolean {
  if (module.byteCodeHar === true) {
    return true;
  }
  return module.byteCodeHar === false && module.moduleType === 'shared';
}

/** Whether the file belongs to a prebuilt bytecode module (bytecode HAR or HSP). */
function isFileInBytecodeModule(context: Context, bytecodePackages: ReadonlySet<string>, fileName: string): boolean {
  const packageName = context.fileManager.queryFileMeta(fileName)?.module?.packageName;
  return packageName !== undefined && bytecodePackages.has(packageName);
}

/**
 * Formats the importing files for the error's more-info field: one absolute
 * path per line, indented under the key. The value starts with a line break
 * because the logger prints the key and the value on the same line.
 */
function formatImporters(importers: readonly string[]): string {
  return `\n${importers.map((importer) => `      ${importer}`).join('\n')}`;
}

function isOfLanguage(context: Context, fileName: string, language: 'static' | 'dynamic'): boolean {
  const isDynamic = context.fileManager.queryFileMeta(fileName)?.language === common.fileUtils.Language.DYNAMIC;
  return language === 'dynamic' ? isDynamic : !isDynamic;
}

function comparePath(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

function extendClosuresWithExemptedSentinels(
  exemptedSentinels: readonly string[],
  staticClosure: Set<string>,
  dynamicClosure: Set<string>,
  dependencyGraph: dependencyResolver.DependencyGraph,
  fileManager: common.fileManager.FileManager,
): void {
  for (const fileName of exemptedSentinels) {
    const isDynamic = fileManager.queryFileMeta(fileName)?.language === common.fileUtils.Language.DYNAMIC;
    const closure = isDynamic ? dynamicClosure : staticClosure;
    closure.add(fileName);
    const reachable = dependencyGraph.getPartialDependencyChain(fileName, (node) =>
      fileManager.isSourceFile(node.fileName),
    );
    for (const file of reachable) {
      closure.add(file);
    }
  }
}

function getDeclgenInputClosure(
  entryFiles: Set<string>,
  dependencyGraph: dependencyResolver.DependencyGraph,
  fileManager: common.fileManager.FileManager,
): Set<string> {
  const closure = new Set<string>();
  for (const entryFile of entryFiles) {
    if (!fileManager.isSourceFile(entryFile)) {
      continue;
    }
    closure.add(entryFile);
    const reachable = dependencyGraph.getPartialDependencyChain(entryFile, (node) =>
      fileManager.isSourceFile(node.fileName),
    );
    for (const file of reachable) {
      closure.add(file);
    }
  }
  return closure;
}
