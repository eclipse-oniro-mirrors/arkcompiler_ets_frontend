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

import * as common from '@interop-toolkits/common';
import type * as compilerConfig from '../../../abilities/compiler-config';
import type * as entryResolution from '../../../abilities/entry-resolution';

interface ArtifactTypes {
  readonly compilerConfigs: ReadonlyMap<string, compilerConfig.CompilerConfigPaths>;
  readonly entries: ReadonlyMap<string, entryResolution.TargetEntries>;
  readonly dependencyClosures: ReadonlyMap<string, readonly string[]>;
  readonly deduplicatedClosures: ReadonlyMap<string, readonly string[]>;
  readonly generation: void;
}

const createArtifact = common.framework.pipeline.createArtifactFactory<ArtifactTypes>();

export const COMPILER_CONFIGS_ARTIFACT: common.framework.pipeline.Artifact<
  'compilerConfigs',
  ReadonlyMap<string, compilerConfig.CompilerConfigPaths>
> = createArtifact('compilerConfigs');

export const ENTRIES_ARTIFACT: common.framework.pipeline.Artifact<
  'entries',
  ReadonlyMap<string, entryResolution.TargetEntries>
> = createArtifact('entries');

export const DEPENDENCY_CLOSURES_ARTIFACT: common.framework.pipeline.Artifact<
  'dependencyClosures',
  ReadonlyMap<string, readonly string[]>
> = createArtifact('dependencyClosures');

export const DEDUPLICATED_CLOSURES_ARTIFACT: common.framework.pipeline.Artifact<
  'deduplicatedClosures',
  ReadonlyMap<string, readonly string[]>
> = createArtifact('deduplicatedClosures');

export const GENERATION_ARTIFACT: common.framework.pipeline.Artifact<'generation', void> = createArtifact('generation');
