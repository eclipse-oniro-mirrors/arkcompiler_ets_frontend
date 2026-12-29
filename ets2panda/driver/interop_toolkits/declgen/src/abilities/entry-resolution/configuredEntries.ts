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
import * as path from 'node:path';

import * as common from '@interop-toolkits/common';
import JSON5 from 'json5';
import type { InteropBuildOption } from '../../shared/generationPlan';
import * as artifactManagement from '../artifact-management';
import * as cacheManagement from '../cache-management';
import type * as projectAbility from '../project';

const CONFIG_FILE = 'interop-config.json5';

/** Source inputs and project options obtained from a configuration-root module. */
export interface ResolvedGenerationEntries {
  readonly entryFiles: readonly string[];
  readonly entryModules: readonly string[];
  readonly buildOption: InteropBuildOption;
}

/** Resolves project options and all interop entries visible from the configuration root. */
export async function resolveConfiguredGenerationEntries(
  configRoot: projectAbility.ModuleMetadata,
  model: projectAbility.ProjectMetadata,
): Promise<ResolvedGenerationEntries> {
  const modules = await createModuleTable(configRoot, model);
  const byPackage = new Map(modules.map((module) => [module.packageName, module]));
  const mainModule = {
    ...modules[0],
    projectRootPath: model.projectRoot,
    cachePath: cacheManagement.resolveCacheLocation(model.projectRoot),
    outputRootPath: artifactManagement.declarationRoot(model.projectRoot, configRoot.packageName),
  };
  const buildOption = await readBuildOption(model.projectRoot);
  const targets = await common.interopConfig.resolveInteropConfig(
    { modules, byPackage, mainModule },
    {
      getLanguage: common.fileUtils.getLanguage,
    },
  );

  const entryFiles = new Set<string>();
  const entryModules = new Set<string>();
  for (const target of targets.values()) {
    if (target.kind === 'package') {
      entryModules.add(target.moduleInfo.packageName);
      continue;
    }
    for (const file of [...target.staticFiles, ...target.dynamicFiles]) {
      entryFiles.add(file);
    }
  }
  return { entryFiles: [...entryFiles], entryModules: [...entryModules], buildOption };
}

async function readBuildOption(projectRoot: string): Promise<InteropBuildOption> {
  const configPath = await existingConfigPath(projectRoot);
  if (configPath === undefined) {
    return { stripInteropMapping: false };
  }
  try {
    const config: unknown = JSON5.parse(await fs.readFile(configPath, 'utf8'));
    if (!isRecord(config)) {
      throw new Error('The project interop configuration must be a JSON5 object.');
    }
    const option = config.interopBuildOption;
    if (option !== undefined && !isRecord(option)) {
      throw new Error('interopBuildOption must be an object.');
    }
    if (option?.stripInteropMapping !== undefined && typeof option.stripInteropMapping !== 'boolean') {
      throw new Error('interopBuildOption.stripInteropMapping must be a boolean.');
    }
    return { stripInteropMapping: option?.stripInteropMapping ?? false };
  } catch (error) {
    throw new common.interopConfig.InteropConfigError({
      description: 'The project interop configuration could not be read or parsed.',
      cause: common.interopConfig.errorMessage(error, 'unknown interop configuration failure'),
      position: configPath,
      solutions: ['Check that the file exists and contains valid JSON5.'],
    });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Includes only the root and its direct/transitive dependencies in the configuration view. */
async function createModuleTable(
  configRoot: projectAbility.ModuleMetadata,
  model: projectAbility.ProjectMetadata,
): Promise<common.interopConfig.InteropConfigModuleInfo[]> {
  const reachable = collectReachableModules(configRoot, model);
  return Promise.all(
    reachable.map(async (module) => ({
      packageName: module.packageName,
      modulePath: module.rootDir,
      dependencies: model.dependencies.edges.filter((edge) => edge.from === module.packageName).map((edge) => edge.to),
      interopConfigPath: await existingConfigPath(module.rootDir),
    })),
  );
}

function collectReachableModules(
  configRoot: projectAbility.ModuleMetadata,
  model: projectAbility.ProjectMetadata,
): projectAbility.ModuleMetadata[] {
  const modules: projectAbility.ModuleMetadata[] = [];
  const visited = new Set<string>();
  const visit = (packageName: string): void => {
    if (visited.has(packageName)) {
      return;
    }
    const module = model.modules.byPackageName.get(packageName);
    if (module === undefined) {
      return;
    }
    visited.add(packageName);
    modules.push(module);
    for (const edge of model.dependencies.edges) {
      if (edge.from === packageName) {
        visit(edge.to);
      }
    }
  };
  visit(configRoot.packageName);
  return modules;
}

/** A missing conventional config is absent; an existing unreadable config remains an error for the resolver. */
async function existingConfigPath(rootDir: string): Promise<string | undefined> {
  const configPath = path.join(rootDir, CONFIG_FILE);
  try {
    await fs.stat(configPath);
    return configPath;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
}
