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

import * as path from 'node:path';
import * as fs from 'node:fs';

import { ModelFindingsError, errorMessage } from '../discovery/errors';
import { LocalProperty } from './localProperty';

const SDK_DIR = 'sdk.dir';
const ENV_OHOS_BASE_SDK_HOME = 'OHOS_BASE_SDK_HOME';
const ENV_DEVECO_SDK_HOME = 'DEVECO_SDK_HOME';
const LOCAL_PROPERTIES = 'local.properties';

/**
 * Read sdk dir from local.properties or env.
 *
 * Failure contract: all problems become one aggregated ModelFindingsError
 * whose findings carry the offending file path — a missing local.properties
 * still degrades to env-only lookup, but an unparsable one, or an sdk dir
 * that is configured nowhere, is a single-finding error the call site can
 * bridge into the diagnostics engine as-is.
 */
export class Property {
  private property: LocalProperty | undefined;
  constructor(projectRoot: string) {
    const localPropertiesPath = path.join(projectRoot, LOCAL_PROPERTIES);
    if (!fs.existsSync(localPropertiesPath)) {
      this.property = undefined;
    } else {
      try {
        this.property = new LocalProperty(localPropertiesPath);
      } catch (err) {
        throw new ModelFindingsError([
          {
            message: `Failed to parse ${LOCAL_PROPERTIES}: ${errorMessage(err)}`,
            filePath: localPropertiesPath,
          },
        ]);
      }
    }
  }

  private get(propKey: string, env: string): string {
    let prop = this.property?.getProperty(propKey);
    if (!prop) {
      prop = process.env[env] || '';
    }
    prop = prop.trim();
    if (prop === '') {
      throw missingSdkFinding(
        `Failed to find sdk path. Please set ${propKey} in local.properties or ${env} in environment variables.`,
      );
    }
    return prop;
  }

  getSdkDir(): string {
    return this.get(SDK_DIR, ENV_OHOS_BASE_SDK_HOME);
  }

  // For harmony os, get hwsdk from env only
  getHwSdkDir(): string {
    const prop = (process.env[ENV_DEVECO_SDK_HOME] || '').trim();
    if (prop === '') {
      throw missingSdkFinding(`Failed to find hwsdk path. Please set ${ENV_DEVECO_SDK_HOME} in environment variables.`);
    }
    return prop;
  }
}

function missingSdkFinding(message: string, filePath?: string): ModelFindingsError {
  return new ModelFindingsError([{ message, filePath }]);
}
