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
 * Logger lifecycle for the log4js binding.
 *
 * log4js is configured lazily on the first `getLogger()` call, so importing
 * this module has no side effects beyond reading the configuration object:
 * tests can `setConfiguration()` first and the change is picked up.
 *
 * `getLogger('dynamic.cache')` style dotted names inherit appenders and level
 * from `dynamic` automatically; unknown root names fall back to `default`.
 */

import log4js, { type Logger } from 'log4js';

import { getConfiguration } from './configuration';

let configured = false;

function ensureConfigured(): void {
  if (!configured) {
    log4js.configure(getConfiguration());
    configured = true;
  }
}

/**
 * Get a logger for `category` (for example `'cli'`, `'dynamic.cache'`).
 * Configures log4js on first use; a later `setConfiguration()` plus
 * `reset()` re-configures it.
 */
export function getLogger(category: string): Logger {
  ensureConfigured();
  return log4js.getLogger(category);
}

/**
 * Re-configure log4js on the next `getLogger()` call. Use after changing the
 * configuration via `setConfiguration()`.
 */
export function reset(): void {
  configured = false;
}

/**
 * Flush and close all appenders (rolling files in particular). Call once
 * before the process exits when file logging is enabled; safe to call when
 * it is not.
 */
export function shutdown(): Promise<void> {
  return new Promise((resolve) => {
    if (!configured) {
      resolve();
      return;
    }
    log4js.shutdown((error) => {
      if (error !== undefined && error !== null) {
        // A failing appender must not break shutdown; stderr is the only
        // channel that is still meaningful at this point.
        process.stderr.write(`warning: log shutdown failed: ${error.message}\n`);
      }
      resolve();
    });
  });
}
