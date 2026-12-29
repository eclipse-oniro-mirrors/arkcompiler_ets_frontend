/*
 * Copyright (c) 2026 Huawei Device Co., Ltd.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import type { GlobalFlags, RunContext } from '../context';
import { createCommandProgress } from '../presenters/progress';
import type { CommandProgressFactory } from '../presenters/progress';

type CommandHandler<Options, Result> = (
  options: Options,
  context: RunContext,
  global: GlobalFlags,
  projectRoot: string,
) => Result | Promise<Result>;

/** Owns the single spinner for a command; dry-run never even constructs one. */
export function withProgress<Options extends { readonly projectDir?: string }, Result>(
  handler: CommandHandler<Options, Result>,
  label: string | ((options: Options) => string),
  createProgress: CommandProgressFactory = createCommandProgress,
): (options: Options, context: RunContext, global: GlobalFlags, projectRoot: string) => Promise<Result> {
  return async (options, context, global, projectRoot) => {
    if (global.dryRun) {
      return await handler(options, context, global, projectRoot);
    }
    const progress = createProgress(global);
    const labelText = typeof label === 'string' ? label : label(options);
    progress.start(labelText);
    try {
      const result = await handler(options, context, global, projectRoot);
      if (context.diagnostics?.hasErrors() === true) {
        progress.fail();
      } else {
        progress.succeed();
      }
      return result;
    } catch (error) {
      progress.fail();
      throw error;
    }
  };
}
