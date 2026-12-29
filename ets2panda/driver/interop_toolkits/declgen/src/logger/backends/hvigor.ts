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
 * The hvigor binding: adapts the four-level text facade onto the injected
 * hvigor logger. Active only when `entry.ts` has injected a `LoggerGetter`.
 *
 * The hvigor logger has no categories, so the category argument is dropped —
 * hvigor build output stays byte-for-byte identical to the pre-facade tool.
 *
 * `error(message)` wraps the text in a LogData with the internal-error code
 * (option A). This is a deliberate lossy channel for *operational* error
 * text only: structured errors (worker failures, runner errors) must be
 * thrown to the process boundary and rendered as proper LogData there —
 * their real codes, causes and solutions survive only on that path.
 */

import { LogData, createHvigorLogger } from '@interop-toolkits/common';
import type { LoggerGetter } from '@interop-toolkits/common';

import type { Backend } from '../types';

const SUBSYSTEM_CODE = '120';

/**
 * hvigor code for operational error text routed through the logger facade
 * (option A: deliberately lossy — structured diagnostics travel the engine).
 */
const OPERATIONAL_ERROR_HVIGOR_CODE = '12000001';

export function createHvigorBackend(loggerGetter: LoggerGetter): Backend {
  const hvigorLogger = createHvigorLogger(SUBSYSTEM_CODE, loggerGetter);

  return {
    info(_category: string, message: string): void {
      hvigorLogger.printInfo(message);
    },
    debug(_category: string, message: string): void {
      hvigorLogger.printDebug(message);
    },
    warn(_category: string, message: string): void {
      hvigorLogger.printWarn(message);
    },
    error(_category: string, message: string): void {
      hvigorLogger.printError(new LogData({ code: OPERATIONAL_ERROR_HVIGOR_CODE, description: message }));
    },
  };
}
