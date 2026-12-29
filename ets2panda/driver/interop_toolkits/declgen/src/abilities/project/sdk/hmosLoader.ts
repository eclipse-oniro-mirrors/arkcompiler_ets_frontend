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
import { logger } from '../../../logger';

import type { SdkComponent } from './component';
import { discoverHmosComponents } from './component';
import { ModelFindingsError } from '../discovery/errors';

const log = logger('cli');

/** The hwsdk side subdirectories, under the versioned `default` directory. */
const HARMONYOS_SIDE = 'hms';
const OPENHARMONY_SIDE = 'openharmony';
export class HmosLoader {
  private static container?: HmosLoader;
  /** Side-keyed component cache: the parsed components of one side's default directory. */
  private readonly bySide = new Map<string, Map<string, SdkComponent>>();

  private constructor(private readonly hosSdkDir: string) {}

  static getInstance(hosSdkDir: string): HmosLoader {
    if (HmosLoader.container?.hosSdkDir !== hosSdkDir) {
      HmosLoader.container = new HmosLoader(hosSdkDir);
    }
    return HmosLoader.container;
  }

  /**
   * The requested components of the unified SDK's OpenHarmony side: the
   * `<hosSdkDir>/default/openharmony/<component>` directory. The version is
   * whatever the installed components carry (read from their own uni-package.json);
   * a side without the requested components is a finding listing them.
   */
  async getHmosSdkComponents(components: readonly string[]): Promise<Map<string, SdkComponent>> {
    return this.sideComponents(OPENHARMONY_SIDE, 'openharmony', components);
  }

  /** The requested ETS components of the HMS side. */
  async getHmsSdkComponents(components: readonly string[]): Promise<Map<string, SdkComponent>> {
    return this.sideComponents(HARMONYOS_SIDE, 'hms', components);
  }

  /** One side's components, cached per side directory. */
  private async sideComponents(
    side: string,
    label: string,
    components: readonly string[],
  ): Promise<Map<string, SdkComponent>> {
    const cached = this.bySide.get(side);
    if (cached !== undefined && components.every((component) => cached.has(component))) {
      log.debug(`hmosLoader: ${label} cache hit (${components.join(', ')})`);
      return this.pick(cached, components);
    }
    log.debug(`hmosLoader: ${label} cache miss, scanning local sdks`);

    const { found, lacked, rootDir } = discoverHmosComponents(this.hosSdkDir, side, components);
    if (lacked.length > 0) {
      throw new ModelFindingsError([
        {
          message: `Missing required ${label} sdk components under ${rootDir}: ${lacked.join(', ')}.`,
        },
      ]);
    }
    const merged = cached ?? new Map<string, SdkComponent>();
    for (const [name, component] of found) {
      merged.set(name, component);
    }
    this.bySide.set(side, merged);
    log.debug(`hmosLoader: cached ${found.size} ${label} component(s)`);
    return this.pick(merged, components);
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
