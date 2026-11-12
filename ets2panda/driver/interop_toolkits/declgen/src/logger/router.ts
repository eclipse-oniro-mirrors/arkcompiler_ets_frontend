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
 * Routing core of the logging facade (SLF4J-style API/binding split).
 *
 * `logger(category)` returns a facade object; every call resolves the current
 * backend, so import order never matters: `taskManager` imports the facade at
 * module top level, `entry.ts` injects the hvigor binding later, and the
 * facade picks it up on the next call.
 *
 * Backends are channel-shaped (`Backend`), not logger-shaped: they receive
 * the category on every call. The hvigor binding ignores it (its logger has
 * no categories); the log4js binding uses it for routing. This keeps backend
 * switching pure delegation — no cache invalidation.
 *
 * Bindings are loaded lazily: importing this module pulls in neither the
 * hvigor binding (and with it the whole `@interop-toolkits/common` tree)
 * nor log4js. Only the binding actually selected at first use pays its
 * loading cost.
 */

import type { Backend, ILogger } from './types';
import type { LoggerGetter } from '@interop-toolkits/common';
import { isMainThread, parentPort } from 'node:worker_threads';
import {
  isWorkerLogMessage,
  WORKER_MESSAGE_KIND,
  type LogLevel,
  type WorkerLogMessage,
} from '../shared/worker/protocol';

let backend: Backend | undefined;
let loggerGetter: LoggerGetter | undefined;

function resolveBackend(): Backend {
  if (backend === undefined) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createHvigorBackend } = require('./backends/hvigor');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createLog4jsBackend } = require('./backends/log4js');
    backend = loggerGetter !== undefined ? createHvigorBackend(loggerGetter) : createLog4jsBackend();
  }
  // backend was just assigned (both factories return Backend); the local
  // declaration type just does not narrow through the aliased require.
  return backend as Backend;
}

/** Facade bound to one category; delegates to the current backend per call. */
class CategoryLogger implements ILogger {
  constructor(private readonly category: string) {}

  info(message: string): void {
    this.write('info', message);
  }

  debug(message: string): void {
    this.write('debug', message);
  }

  warn(message: string): void {
    this.write('warn', message);
  }

  error(message: string): void {
    this.write('error', message);
  }

  private write(level: LogLevel, message: string): void {
    if (!isMainThread && parentPort !== null) {
      const event: WorkerLogMessage = {
        kind: WORKER_MESSAGE_KIND.log,
        level,
        category: this.category,
        message,
      };
      parentPort.postMessage(event);
      return;
    }
    resolveBackend()[level](this.category, message);
  }
}

const facades = new Map<string, ILogger>();

/**
 * Get the logger for `category` (e.g. `'static'`, `'static.taskManager'`).
 * In hvigor mode the category is ignored by the backend; in CLI mode it
 * routes the event (dotted children inherit their parent's configuration).
 */
export function logger(category: string): ILogger {
  let facade = facades.get(category);
  if (facade === undefined) {
    facade = new CategoryLogger(category);
    facades.set(category, facade);
  }
  return facade;
}

/** Forwards a worker log event to the main thread's existing backend. */
export function forwardWorkerLog(message: unknown): boolean {
  if (!isWorkerLogMessage(message)) {
    return false;
  }
  logger(message.category)[message.level](message.message);
  return true;
}

/**
 * Switch to the hvigor binding. Called by `entry.ts` before any output when
 * declgen runs under a build. Without it (or with an undefined getter) the
 * log4js binding stays active, which is the standalone-CLI default.
 */
export function initializeLogger(getter?: LoggerGetter): void {
  loggerGetter = getter;
  backend = undefined; // re-resolve on next use
}

/**
 * Flush and close the active backend (rolling files in particular). Call once
 * before process exit; resolves immediately when there is nothing to flush.
 */
export function shutdownLogger(): Promise<void> {
  return backend?.shutdown?.() ?? Promise.resolve();
}

/**
 * The CLI run log: appends every event (debug and up) to one file per run.
 * Only backends with files implement it; a binding without (hvigor mode
 * logs through hvigor) reports `false` and the run carries on without a
 * log file.
 */
export function setRunLogFile(file: string): boolean {
  return resolveBackend().setRunLogFile?.(file) ?? false;
}
