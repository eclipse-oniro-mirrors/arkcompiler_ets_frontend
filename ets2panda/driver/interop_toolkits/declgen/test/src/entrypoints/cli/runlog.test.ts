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

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { startRunLog, RUN_LOG_DIR } from '../../../../src/entrypoints/cli/runlog';
import { logger, shutdownLogger } from '../../../../src/logger';

describe('run log', () => {
  let cacheDir: string;
  let logDir: string;
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'declgen-runlog-'));
    logDir = path.join(cacheDir, RUN_LOG_DIR);
    warnSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(async () => {
    await shutdownLogger();
    jest.restoreAllMocks();
    fs.rmSync(cacheDir, { recursive: true, force: true });
  });

  /** The single interop-decl-*.log the run created (pruning aside). */
  function runLogFile(): string {
    const names = fs.readdirSync(logDir).filter((name) => name.startsWith('interop-decl-'));
    expect(names).toHaveLength(1);
    return path.join(logDir, names[0]);
  }

  test('a command action gets one debug-level log file', async () => {
    startRunLog(cacheDir);
    logger('cli').debug('the message the console filters out');
    await shutdownLogger();
    const file = runLogFile();
    expect(file).toMatch(/interop-decl-\d{8}-\d{6}-\d+\.log$/);
    // Debug content in the file, none on the console (info level filters it).
    expect(fs.readFileSync(file, 'utf-8')).toContain('the message the console filters out');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  test('the newest five files survive a run', () => {
    fs.mkdirSync(logDir, { recursive: true });
    const fakes = [
      'interop-decl-20250101-000000-1.log',
      'interop-decl-20250102-000000-2.log',
      'interop-decl-20250103-000000-3.log',
      'interop-decl-20250104-000000-4.log',
      'interop-decl-20250105-000000-5.log',
      'interop-decl-20250106-000000-6.log',
    ];
    for (const name of fakes) {
      fs.writeFileSync(path.join(logDir, name), '');
    }
    startRunLog(cacheDir);
    const names = fs.readdirSync(logDir).sort();
    // The four newest fakes survive plus this run's file; the two oldest are gone.
    expect(names.filter((name) => fakes.includes(name))).toEqual([
      'interop-decl-20250103-000000-3.log',
      'interop-decl-20250104-000000-4.log',
      'interop-decl-20250105-000000-5.log',
      'interop-decl-20250106-000000-6.log',
    ]);
    expect(names.filter((name) => name.startsWith('interop-decl-'))).toHaveLength(5);
  });

  test('a disk that cannot hold the file degrades to one warning', async () => {
    // A file where the log directory should be: the mkdir fails.
    fs.writeFileSync(logDir, '');
    startRunLog(cacheDir);
    const rendered = warnSpy.mock.calls.map((call) => call.join(' ')).join('\n');
    expect(rendered).toContain('warning: cannot write the run log');
    // And the run carries on: logging goes nowhere without a file.
    logger('cli').debug('still running');
    await shutdownLogger();
  });
});
