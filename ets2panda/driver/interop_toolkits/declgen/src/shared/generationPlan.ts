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

import type * as projectAbility from '../abilities/project';

export interface InteropBuildOption {
  readonly stripInteropMapping: boolean;
}

/** Complete, presentation-independent input of declaration generation. */
export interface GenerationPlan {
  /** Explicit source files; configured selections are already resolved to absolute paths. */
  readonly entryFiles: string[];
  /** Package names whose source code is a generation input, never the gen configuration-root argument. */
  readonly entryModules: string[];
  readonly buildOption: InteropBuildOption;
  /** Effective product name, including the default-product fallback. */
  readonly product: string;
  readonly sdk: projectAbility.ProjectSdk;
  readonly projectMetadata: projectAbility.ProjectMetadata;
  readonly targets: string[];
}
