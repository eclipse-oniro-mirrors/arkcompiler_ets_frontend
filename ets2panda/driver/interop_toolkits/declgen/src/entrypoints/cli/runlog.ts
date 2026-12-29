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
 * The run log (README "Run log"): one file per command action under
 * `<cache-dir>/.logs/`, debug level — the file keeps what the console
 * filters out. Decisions (2026-11-05):
 *
 * - Command actions start it once the cache location is resolved; usage
 *   errors and --help never touch the disk, and runs that fail before the
 *   project root resolves have no place to log to.
 * - The newest five files are kept (this run's included); older ones are
 *   removed best-effort. The names sort chronologically, so the sort is
 *   the age.
 * - A disk that cannot hold the file (no permission, the path is not a
 *   directory) degrades to one warning on stderr — the run itself never
 *   fails over logging.
 *
 * A dry-run `clean cache` retains its run log. A real clean removes the cache
 * and intentionally does not create a new log during that command.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

import { setRunLogFile } from '../../logger';
import { warn } from './presenters/output';

/** Under the cache directory, hidden like the cache itself. */
export const RUN_LOG_DIR = '.logs';

/** How many run log files survive a run (the current one included). */
const KEEP_RUN_LOGS = 5;

/**
 * Starts the run log for a command action: creates the newest file under
 * `<cacheDir>/.logs/`, routes every log event to it, and prunes the older
 * files beyond the newest five. Never throws.
 */
export function startRunLog(cacheDir: string): void {
  const dir = path.join(cacheDir, RUN_LOG_DIR);
  const file = path.join(dir, `interop-decl-${runLogStamp(new Date())}-${process.pid}.log`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    // Pre-flight: the appender must be able to create the file — failing
    // here (and only here) is what the degradation warning reports.
    fs.closeSync(fs.openSync(file, 'a'));
  } catch (err) {
    warn(`cannot write the run log '${file}': ${(err as Error).message}`);
    return;
  }
  if (!setRunLogFile(file)) {
    return; // a binding without files (hvigor mode): no run log there
  }
  pruneRunLogs(dir);
}

/** `YYYYMMDD-HHmmss`, local time, zero-padded: readable and sortable. */
function runLogStamp(now: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${date}-${time}`;
}

/** Keeps the newest KEEP_RUN_LOGS files; anything else is best-effort. */
function pruneRunLogs(dir: string): void {
  let names: readonly string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  const runLogs = names.filter((name) => name.startsWith('interop-decl-') && name.endsWith('.log')).sort();
  for (const name of runLogs.slice(0, Math.max(0, runLogs.length - KEEP_RUN_LOGS))) {
    try {
      fs.rmSync(path.join(dir, name), { force: true });
    } catch {
      // Best effort: a stale file that will not go is not worth a warning.
    }
  }
}
