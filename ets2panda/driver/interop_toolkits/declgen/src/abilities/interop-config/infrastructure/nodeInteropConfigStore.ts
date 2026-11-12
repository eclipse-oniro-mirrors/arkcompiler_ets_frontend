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
import * as common from '@interop-toolkits/common';

import { writeFileAtomic } from '../../../infrastructure/filesystem/atomicWriter';
import type { InteropConfigStore, ModuleConfigDocument } from '../application/interopConfigStore';

export const nodeInteropConfigStore: InteropConfigStore = {
  read: readModuleConfig,
  writeAtomic: writeFileAtomic,
};

export async function readModuleConfig(
  configPath: string,
  packageName: string,
): Promise<ModuleConfigDocument | undefined> {
  let content: string;
  try {
    content = await fs.readFile(configPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
  return { content, config: common.interopConfig.parseInteropConfig(content, packageName, configPath) };
}
