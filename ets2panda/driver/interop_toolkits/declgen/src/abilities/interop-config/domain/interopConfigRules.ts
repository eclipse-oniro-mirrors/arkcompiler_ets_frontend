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

import type * as projectAbility from '../../project';
import type { InteropEntryAdditions } from './interopConfigEditor';

export interface AddedFile {
  readonly absolutePath: string;
  readonly configuredPath: string;
  readonly owner: projectAbility.ModuleMetadata;
  readonly kind: 'static' | 'dynamic';
}

/** A domain violation; the application boundary supplies its presentation category. */
export class InteropConfigRuleError extends Error {
  constructor(
    message: string,
    readonly hint?: string,
  ) {
    super(message);
    this.name = 'InteropConfigRuleError';
  }
}

export async function resolveAddedFile(
  input: string,
  absolutePath: string,
  model: projectAbility.ProjectMetadata,
): Promise<AddedFile> {
  const owner = findOwner(absolutePath, model);
  if (owner === undefined) {
    throw new InteropConfigRuleError(
      `input file '${input}' does not belong to a project module or installed dependency`,
    );
  }
  const configuredPath = path.relative(owner.rootDir, absolutePath).split(path.sep).join('/');
  if (!['.ats', '.ets', '.ts', '.js'].includes(path.extname(absolutePath))) {
    throw new InteropConfigRuleError(`input file '${input}' has an unsupported interop source extension`);
  }
  const language = await common.fileUtils.getLanguage(absolutePath);
  const kind = language === common.fileUtils.Language.STATIC ? 'static' : 'dynamic';
  return { absolutePath, configuredPath, owner, kind };
}

function findOwner(filePath: string, model: projectAbility.ProjectMetadata): projectAbility.ModuleMetadata | undefined {
  return model.modules.all
    .filter((module) => isInside(module.rootDir, filePath))
    .sort((left, right) => right.rootDir.length - left.rootDir.length)[0];
}

function isInside(root: string, filePath: string): boolean {
  const relative = path.relative(root, filePath);
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

export function validateDependencyScope(
  files: readonly AddedFile[],
  entryModule: projectAbility.ModuleMetadata,
  model: projectAbility.ProjectMetadata,
): void {
  const scope = reachablePackages(entryModule.packageName, model);
  for (const file of files) {
    if (!scope.has(file.owner.packageName)) {
      throw new InteropConfigRuleError(
        `package '${file.owner.packageName}' is not in entry module '${entryModule.name}' dependency scope`,
        'declare the dependency in oh-package.json5 before adding its interop entries',
      );
    }
  }
}

function reachablePackages(rootPackage: string, model: projectAbility.ProjectMetadata): ReadonlySet<string> {
  const reachable = new Set<string>([rootPackage]);
  const pending = [rootPackage];
  while (pending.length > 0) {
    const from = pending.pop() as string;
    for (const edge of model.dependencies.edges) {
      if (edge.from === from && !reachable.has(edge.to)) {
        reachable.add(edge.to);
        pending.push(edge.to);
      }
    }
  }
  return reachable;
}

type ModuleConfig = common.interopConfig.InteropConfigFile;
type FileLists = Partial<Record<AddedFile['kind'], string[]>>;

export function collectAdditions(
  existing: ModuleConfig | undefined,
  entryModule: projectAbility.ModuleMetadata,
  files: readonly AddedFile[],
): InteropEntryAdditions {
  const own: FileLists = {};
  const sources = new Map<string, FileLists>();
  const entries = existing?.interopEntries;
  for (const file of files) {
    const name = file.owner.packageName;
    const local = name === entryModule.packageName;
    if (!local && entries?.dependency?.package?.includes(name)) {
      continue;
    }
    const current = local ? entries : entries?.dependency?.source?.[name];
    const otherKind = file.kind === 'static' ? 'dynamic' : 'static';
    if (current?.[otherKind]?.includes(file.configuredPath)) {
      throw new InteropConfigRuleError(
        `'${file.configuredPath}' is a ${file.kind} file already listed as ${otherKind}`,
      );
    }
    if (current?.[file.kind]?.includes(file.configuredPath)) {
      continue;
    }
    const target = local ? own : (sources.get(name) ?? {});
    const paths = (target[file.kind] ??= []);
    if (!paths.includes(file.configuredPath)) {
      paths.push(file.configuredPath);
    }
    if (!local) {
      sources.set(name, target);
    }
  }
  return sources.size === 0 ? own : { ...own, dependency: { source: Object.fromEntries(sources) } };
}

export function createConfigContent(additions: InteropEntryAdditions): string {
  const config: ModuleConfig = { interopEntries: additions };
  return `${JSON.stringify(config, null, 2)}\n`;
}
