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
 * log4js configuration for the log4js binding, the default backend of the
 * standalone CLI (`interop-decl`).
 *
 * The configuration is plain data in the log4js `Configuration` shape:
 * appenders describe where events go, categories map logger names to
 * appenders and a level. Category names mirror the `src/` layout (`cli`,
 * `runner`, `static`, `dynamic`), and dotted child categories such as
 * `dynamic.cache` or `static.taskManager` inherit from their parent
 * automatically.
 *
 * Environment variables, evaluated once at import time:
 *
 *   DECLGEN_LOG_LEVEL   level override; wins over LOG_LEVEL
 *   LOG_LEVEL           level override (generic name)
 *   DECLGEN_LOG_FILE    opt-in rolling file log; without it nothing is
 *                       written to disk
 *
 * This module only holds the configuration. When log4js is (re)configured is
 * decided by `lifecycle.ts`; see the folder README.
 */

import * as path from 'node:path';

import { levels, type Configuration } from 'log4js';

/** Diagnostics layout on stderr: level, category, message. */
const STDERR_PATTERN = '[%p] %c - %m';

/** File layout: timestamp, level, category, message. */
const FILE_PATTERN = '[%d{yyyy-MM-dd hh:mm:ss.SSS}] [%p] %c - %m';

/** Daily rotation; how many rotated files to keep besides the hot one. */
const ROLLING_PATTERN = 'yyyy-MM-dd';
const NUM_BACKUPS = 7;

/** Level used when neither DECLGEN_LOG_LEVEL nor LOG_LEVEL is set. */
const DEFAULT_LEVEL = 'info';

/** Categories mirror the `src/` layout; `default` is the log4js fallback. */
const CATEGORY_NAMES = ['default', 'cli', 'runner', 'static', 'dynamic'] as const;

/**
 * Resolve the level override. `DECLGEN_LOG_LEVEL` wins over the generic
 * `LOG_LEVEL`; an invalid value is reported and ignored.
 */
function resolveLevel(env: NodeJS.ProcessEnv): string | undefined {
  const raw = env.DECLGEN_LOG_LEVEL ?? env.LOG_LEVEL;
  if (raw === undefined || raw === '') {
    return undefined;
  }
  const candidate = raw.toUpperCase();
  if (levels.levels.some((level) => level.levelStr === candidate)) {
    return candidate;
  }
  process.stderr.write(
    `warning: ignoring invalid log level '${raw}'; expected ALL, TRACE, DEBUG, INFO, WARN, ERROR, FATAL or OFF\n`,
  );
  return undefined;
}

/** `logs/declgen.log` -> `logs/declgen.errors.log`, preserving the extension. */
function errorsFileName(logFile: string): string {
  const ext = path.extname(logFile);
  const base = ext !== '' ? logFile.slice(0, -ext.length) : logFile;
  return `${base}.errors${ext}`;
}

function buildDefaultConfiguration(env: NodeJS.ProcessEnv): Configuration {
  const level = resolveLevel(env) ?? DEFAULT_LEVEL;

  const appenders: Configuration['appenders'] = {
    stderr: {
      type: 'stderr',
      layout: { type: 'pattern', pattern: STDERR_PATTERN },
    },
  };

  // stderr diagnostics are always on; the rolling file log is opt-in so that
  // a plain CLI run never writes to disk.
  const names = ['stderr'];
  const logFile = env.DECLGEN_LOG_FILE;
  if (logFile !== undefined && logFile !== '') {
    appenders.file = {
      type: 'dateFile',
      filename: logFile,
      pattern: ROLLING_PATTERN,
      numBackups: NUM_BACKUPS,
      keepFileExt: true,
      layout: { type: 'pattern', pattern: FILE_PATTERN },
    };
    appenders.errorsFile = {
      type: 'dateFile',
      filename: errorsFileName(logFile),
      pattern: ROLLING_PATTERN,
      numBackups: NUM_BACKUPS,
      keepFileExt: true,
      layout: { type: 'pattern', pattern: FILE_PATTERN },
    };
    // The classic log4js filter chain: every event goes to `file`, and ERROR
    // and above additionally to `errorsFile`.
    appenders.errorsFilter = {
      type: 'logLevelFilter',
      level: 'ERROR',
      appender: 'errorsFile',
    };
    names.push('file', 'errorsFilter');
  }

  const categories: Configuration['categories'] = {};
  for (const name of CATEGORY_NAMES) {
    categories[name] = { appenders: [...names], level };
  }

  return { appenders, categories };
}

let configuration: Configuration = buildDefaultConfiguration(process.env);

/**
 * Replace the configuration. The new object takes effect on the next
 * `getLogger()` call (see `logger.ts`); mutating the previous object in
 * place is not detected, so always pass a freshly built object.
 */
export function setConfiguration(config: Configuration): void {
  configuration = config;
}

/** The configuration log4js will be (re)configured with. */
export function getConfiguration(): Configuration {
  return configuration;
}

/**
 * The run log: one plain file per CLI run, debug level, attached to every
 * category. The category level has to drop to debug so events reach the
 * file at all; the stderr appender keeps its level through a logLevelFilter
 * wrapper, so the console output is unchanged. The caller must follow up
 * with lifecycle's `reset()` so log4js reconfigures (see the binding index).
 */
export function enableRunLogFile(file: string): void {
  const current = getConfiguration();
  // The console level is the env-resolved one. It cannot come from the
  // current configuration: an already file-enabled one has its category
  // levels lowered to debug for the previous run's file, and that must not
  // become the console's level.
  const consoleLevel = resolveLevel(process.env) ?? DEFAULT_LEVEL;
  const appenders = { ...current.appenders };
  appenders.stderrFilter = { type: 'logLevelFilter', level: consoleLevel, appender: 'stderr' };
  appenders.runFile = { type: 'file', filename: file, layout: { type: 'pattern', pattern: FILE_PATTERN } };
  const categories: Configuration['categories'] = {};
  for (const name of CATEGORY_NAMES) {
    // Every appender the current configuration attached stays attached (the
    // DECLGEN_LOG_FILE opt-in in particular); stderr itself is reached
    // through the level filter from now on.
    const attached = (current.categories[name]?.appenders ?? ['stderr'])
      .map((appender) => (appender === 'stderr' ? 'stderrFilter' : appender))
      .filter((appender) => appender !== 'runFile');
    categories[name] = { appenders: [...attached, 'runFile'], level: 'debug' };
  }
  setConfiguration({ appenders, categories });
}
