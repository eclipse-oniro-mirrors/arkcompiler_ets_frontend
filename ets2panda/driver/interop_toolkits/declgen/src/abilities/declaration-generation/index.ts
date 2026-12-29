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

import type * as projectAbility from '../project';
import type * as cacheManagement from '../cache-management';
import type * as declarationPlanning from '../declaration-planning';
import { generateStaticDeclarations } from './staticAdapter';

export interface TargetContext {
  readonly projectMetadata: projectAbility.ProjectMetadata;
  readonly sdk: projectAbility.SdkLayout;
  readonly targetLayout: cacheManagement.TargetCacheLayout;
}

export interface TargetGenerationRequest extends TargetContext {
  readonly artifacts: readonly declarationPlanning.PlannedArtifact[];
}

export type ArtifactResult =
  | { readonly outputPath: string; readonly status: 'written'; readonly hash: string }
  | { readonly outputPath: string; readonly status: 'reused' | 'unknown' };

export interface TargetGenerationResult {
  readonly target: string;
  readonly artifacts: readonly ArtifactResult[];
}

export async function generateTargetDeclarations(request: TargetGenerationRequest): Promise<TargetGenerationResult> {
  const statics = request.artifacts.filter((artifact) => artifact.language === 'static');
  const dynamics = request.artifacts.filter((artifact) => artifact.language === 'dynamic');
  const results = statics.length ? await generateStaticDeclarations(request, statics) : [];
  if (dynamics.length) {
    const { generateDynamicDeclarations } = await import('./dynamicAdapter');
    const dynamicResults = await generateDynamicDeclarations(request, dynamics);
    return { target: request.targetLayout.targetName, artifacts: results.concat(dynamicResults) };
  }
  return { target: request.targetLayout.targetName, artifacts: results };
}
