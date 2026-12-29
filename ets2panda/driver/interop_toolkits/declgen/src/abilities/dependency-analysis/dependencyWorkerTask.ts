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

import * as dependencyResolver from 'dependency-resolver';
import * as path from 'node:path';

import type { AnalysisInput } from './index';
import type * as cacheManagement from '../cache-management';
import type * as compilerConfig from '../compiler-config';
import { readTsCompilerOptions } from '../../shared/readTsCompilerOptions';
import { createTargetFileManager } from './targetFileManager';

export type DependencyWorkerKind = 'static' | 'dynamic';

export interface DependencyWorkerInput {
  readonly kind: DependencyWorkerKind;
  readonly targetName: string;
  readonly entries: readonly string[];
  readonly configs: compilerConfig.CompilerConfigPaths;
}

export interface DependencyWorkerRequest {
  readonly plan: AnalysisInput;
  readonly targetLayout: cacheManagement.TargetCacheLayout;
  readonly input: DependencyWorkerInput;
}

/** Executes exactly one language resolver inside a dependency worker. */
export function resolveDependencyWorker({ plan, targetLayout, input }: DependencyWorkerRequest): readonly string[] {
  const context: dependencyResolver.Context = {
    fileManager: createTargetFileManager(plan),
    cachePath: targetLayout.depAnalyzer,
  };
  if (input.kind === 'dynamic') {
    const resolver = new dependencyResolver.DynamicResolver(
      plan.projectMetadata.projectRoot,
      readTsCompilerOptions(input.configs.tsconfigPath),
      undefined,
      { includeSdkFiles: false },
    );
    resolver.setContext(context);
    return [...resolver.resolve([...input.entries]).nodes.keys()];
  }
  const depAnalyzerPath = path.join(plan.sdk.layout.buildTools.static, 'ets2panda', 'bin', 'dependency_analyzer');
  const resolver = new dependencyResolver.StaticResolver(depAnalyzerPath, input.configs.arktsconfigPath, {
    includeSdkFiles: false,
  });
  resolver.setContext(context);
  return [...resolver.resolve([...input.entries]).nodes.keys()];
}
