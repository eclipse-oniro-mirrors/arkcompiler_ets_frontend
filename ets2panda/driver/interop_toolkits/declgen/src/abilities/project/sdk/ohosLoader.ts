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
 * The OpenHarmony SDK loader: a version-keyed cache over the versioned
 * directories of an SDK root. sdkmanager-free by design (see component.ts)
 * — the discovery reads the component's own oh-uni-package.json, so the
 * newest SDK works the day it is installed, no mapping table involved.
 */

import type { SdkComponent } from './component';
import { discoverOhosComponents } from './component';
import { ModelFindingsError } from '../discovery/errors';
import { logger } from '../../../logger';

const log = logger('cli');

export class OhosLoader {
  private static container?: OhosLoader;
  /** Version-keyed component cache: the parsed components of one versioned directory. */
  private readonly byVersion = new Map<string, Map<string, SdkComponent>>();

  private constructor(private readonly sdkDir: string) {}

  static getInstance(sdkDir: string): OhosLoader {
    if (OhosLoader.container?.sdkDir !== sdkDir) {
      OhosLoader.container = new OhosLoader(sdkDir);
    }
    return OhosLoader.container;
  }

  /**
   * The requested components of one SDK version. `version` is the versioned
   * directory name (an API number or an M.S.F string — whatever the disk
   * spells); a version whose directory is incomplete is a finding listing
   * the lacking components.
   */
  async getOhosSdkComponents(version: string, components: readonly string[]): Promise<Map<string, SdkComponent>> {
    const cached = this.byVersion.get(version);
    if (cached !== undefined && this.allPresent(cached, components)) {
      log.debug(`ohosLoader: cache hit for version '${version}' (${components.join(', ')})`);
      return this.pick(cached, components);
    }
    log.debug(`ohosLoader: cache miss for version '${version}', scanning local sdks`);

    const { found, lacked, versionDir } = discoverOhosComponents(this.sdkDir, version, components);
    if (lacked.length > 0) {
      throw new ModelFindingsError([
        {
          message: `Missing required openharmony sdk components under ${versionDir}: ${lacked.join(', ')}.`,
        },
      ]);
    }
    // Cache per version directory: merge with whatever a wider request put in.
    const merged = cached ?? new Map<string, SdkComponent>();
    for (const [name, component] of found) {
      merged.set(name, component);
    }
    this.byVersion.set(version, merged);
    log.debug(`ohosLoader: cached ${found.size} component(s) for version '${version}'`);
    return this.pick(merged, components);
  }

  /** True when every requested component is in the cache. */
  private allPresent(cached: Map<string, SdkComponent>, components: readonly string[]): boolean {
    return components.every((component) => cached.has(component));
  }

  private pick(all: Map<string, SdkComponent>, components: readonly string[]): Map<string, SdkComponent> {
    const result = new Map<string, SdkComponent>();
    for (const component of components) {
      const entry = all.get(component);
      if (entry !== undefined) {
        result.set(component, entry);
      }
    }
    return result;
  }
}
