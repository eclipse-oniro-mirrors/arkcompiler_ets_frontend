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
 * The log4js binding: the default backend for the standalone CLI. Diagnostics
 * go to stderr (the CLI output contract keeps stdout for results); rolling
 * file logging is opt-in via DECLGEN_LOG_FILE. See configuration.ts for the
 * full environment documentation.
 */

import type { Backend } from '../../types';
import { enableRunLogFile } from './configuration';
import { getLogger, reset, shutdown } from './lifecycle';

export function createLog4jsBackend(): Backend {
  return {
    info(category: string, message: string): void {
      getLogger(category).info(message);
    },
    debug(category: string, message: string): void {
      getLogger(category).debug(message);
    },
    warn(category: string, message: string): void {
      getLogger(category).warn(message);
    },
    error(category: string, message: string): void {
      getLogger(category).error(message);
    },
    shutdown(): Promise<void> {
      return shutdown();
    },
    setRunLogFile(file: string): boolean {
      enableRunLogFile(file);
      // Reconfigure on the next getLogger: either log4js has not been
      // configured yet (the file lands in the first configuration) or it
      // has (the reset swaps the configuration in).
      reset();
      return true;
    },
  };
}
