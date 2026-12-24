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

import { Extension, Language, getLanguageFromSourceCode } from '../fileUtils';

/**
 * Adapter for the build-environment facts needed while resolving interop
 * configurations.
 *
 * Custom hosts are merged over the default host the way a customized
 * `ts.CompilerHost` is: every provided method replaces its default, and
 * unprovided methods fall back to the default implementation.
 */
export interface InteropConfigHost {
  /**
   * Returns the language of the file at `filePath`: `.ats` files are static by
   * suffix, `.ets` files are classified by their directive prologue. Receives
   * an absolute path; implementations normalize it as needed.
   */
  getLanguage(filePath: string): Promise<Language>;
}

/** Creates the default host that custom hosts are merged over. */
export function createDefaultInteropConfigHost(): InteropConfigHost {
  return {
    async getLanguage(filePath: string): Promise<Language> {
      if (filePath.endsWith(Extension.ATS)) {
        return Language.STATIC;
      }
      const sourceCode = await fs.readFile(filePath, 'utf8');
      return getLanguageFromSourceCode(sourceCode);
    },
  };
}

/**
 * Creates a host where each provided custom method overrides its default,
 * mirroring how `ts.CompilerHost` instances are customized. Explicitly
 * undefined methods keep the default instead of overriding it.
 *
 * New host methods must be wired into this merge explicitly.
 */
export function createInteropConfigHost(custom: Partial<InteropConfigHost>): InteropConfigHost {
  const host = createDefaultInteropConfigHost();
  if (custom.getLanguage !== undefined) {
    host.getLanguage = custom.getLanguage;
  }
  return host;
}
