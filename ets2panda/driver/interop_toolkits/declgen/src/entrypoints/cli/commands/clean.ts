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
 * `clean cache` removes only the project's fixed build/.declgen directory.
 * Project-root validation happens before this handler; no model load or
 * generation plan is needed. A missing directory is already clean.
 */

import { runCleanWorkflow } from '../../../workflows/clean';
import { ExitCode } from '../errors';
import { heading, info } from '../presenters/output';
import type { GlobalFlags, RunContext } from '../context';
import { requireProjectRoot } from '../context';
import { withRunLog } from './withRunLog';
import { withProgress } from './withProgress';

export interface CleanCacheOptions {
  /** Project root directory; `undefined` uses the cwd. */
  readonly projectDir?: string;
}

export const runCleanCache = (
  options: CleanCacheOptions,
  context: RunContext,
  global: GlobalFlags,
): ReturnType<typeof execute> => {
  if (!global.dryRun) {
    // This run removes its own log destination; do not recreate it during
    // command finalization just to record the removal.
    return execute(options, context, global, requireProjectRoot(context, options.projectDir));
  }
  return runWithLog(options, context, global);
};

const execute = withProgress(
  async (_options: CleanCacheOptions, _context: RunContext, global: GlobalFlags, projectRoot: string) => {
    const cache = await runCleanWorkflow(projectRoot, global.dryRun);

    info(heading(`clean cache${global.dryRun ? ' (dry-run)' : ''}`));
    info(`  project:   ${projectRoot}`);
    info(`  cache:     ${cache}`);
    info(`  status:    ${global.dryRun ? 'would remove' : 'removed'}`);

    return ExitCode.SUCCESS;
  },
  'Cleaning cache',
);

const runWithLog = withRunLog(execute);
