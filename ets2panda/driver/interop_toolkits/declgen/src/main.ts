#!/usr/bin/env node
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

import { run } from './entrypoints/cli/run';
import { ExitCode } from './entrypoints/cli/errors';

// `npm run` changes the working directory to the package root; INIT_CWD keeps
// the directory the user actually invoked it from, which is what the
// cwd-sensitive commands (entry-module selection, add file paths) need.
const cwd = process.env.INIT_CWD ?? process.cwd();

// CommonJS has no top-level await, so the async run settles the exit code
// from its promise. run() reports everything it catches itself; the rejection
// handler only guards the reporting path, keeping the exit-code contract.
run(process.argv.slice(2), { cwd }).then(
  (exitCode) => {
    if (exitCode !== ExitCode.SUCCESS) {
      process.exitCode = exitCode;
    }
  },
  (err) => {
    process.exitCode = ExitCode.CONFIG;
    console.error(`internal error: ${err instanceof Error ? err.message : String(err)}`);
  },
);
