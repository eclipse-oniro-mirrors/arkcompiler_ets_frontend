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
import { statSync } from 'node:fs';
import * as path from 'node:path';

import * as common from '@interop-toolkits/common';

import { Declgen, logger } from '../../engines/dynamic';
import { readTsCompilerOptions } from '../../shared/readTsCompilerOptions';
import type * as declarationPlanning from '../declaration-planning';
import * as artifactManagement from '../artifact-management';
import { loadUiPlugin } from './uiPlugin';
import type { ArtifactResult, TargetContext } from './index';

export async function generateDynamicDeclarations(
  { sdk, projectMetadata, targetLayout }: TargetContext,
  artifacts: readonly declarationPlanning.PlannedArtifact[],
): Promise<ArtifactResult[]> {
  const outputs = new Map(artifacts.map(({ sourcePath, outputPath }) => [sourcePath, outputPath]));
  const libRoot = path.join(sdk.buildTools.dynamic, 'ets-loader', 'declarations');
  const libFiles = await readLibraryFiles(libRoot);
  const declgen = new Declgen(
    {
      inputFiles: [...outputs.keys()],
      libFiles,
      rootDir: projectMetadata.projectRoot,
      features: { enableInteropTypesFix: true },
      incremental: true,
      cacheDir: path.join(targetLayout.dynamicDeclgen, 'cache'),
      verifyOutputs: true,
      plugins: loadUiPlugin(sdk.plugins.dynamic),
    },
    readTsCompilerOptions(path.join(targetLayout.root, 'tsconfig.json')),
  );
  logger.Logger.init(new logger.SilentLogger());
  const result = declgen.run();
  const written = new Map<string, string>();
  result.emit((fileName, content, meta) => {
    const sourcePath = common.fileUtils.normalizePath(fileName);
    const outputPath = outputs.get(sourcePath);
    if (outputPath === undefined) {
      throw new common.errors.InternalError(`Output path for ${fileName} not found in file manager.`);
    }
    artifactManagement.writeDeclaration(outputPath, content);
    written.set(sourcePath, meta.hash);
    return { artifactPath: outputPath };
  });
  return artifacts.map(({ sourcePath, outputPath }) => {
    const hash = written.get(sourcePath);
    if (hash !== undefined) {
      return { outputPath, status: 'written', hash };
    }
    // Affected inputs can also skip emit. Absence of a callback alone is not reuse evidence.
    const reused = !result.affectedFiles.has(sourcePath) && statSync(outputPath, { throwIfNoEntry: false })?.isFile();
    return { outputPath, status: reused ? 'reused' : 'unknown' };
  });
}

async function readLibraryFiles(libRoot: string): Promise<string[]> {
  try {
    return (await fs.readdir(libRoot))
      .filter((file) => file.endsWith('.d.ts'))
      .map((file) => common.fileUtils.normalizePath(path.join(libRoot, file)));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
}
