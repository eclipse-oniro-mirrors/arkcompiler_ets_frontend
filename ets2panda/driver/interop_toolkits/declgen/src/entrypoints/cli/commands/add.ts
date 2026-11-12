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

import { withRunLog } from './withRunLog';
import { withProgress } from './withProgress';
import { createGenerationWorkflow } from '../../../composition/generateCommand';
import { runAddWorkflow, type AddOptions } from '../../../workflows/add';
import * as interopConfigAbility from '../../../abilities/interop-config';
import * as projectAbility from '../../../abilities/project';
import * as cacheManagement from '../../../abilities/cache-management';
import type { GlobalFlags, RunContext } from '../context';
import { ConfigError, ExitCode } from '../errors';
import { heading, info } from '../presenters/output';
import { printGenerationPlan } from '../presenters/generationPlan';

async function addCommand(
  options: AddOptions,
  context: RunContext,
  global: GlobalFlags,
  projectRoot: string,
): Promise<ExitCode> {
  const workflow = createGenerationWorkflow(cacheManagement.resolveCacheLocation(projectRoot), context.diagnostics);
  try {
    const plan = await runAddWorkflow(options, context.cwd, projectRoot, global.dryRun, workflow, (result) => {
      info(heading(global.dryRun ? 'add (dry-run)' : 'add'));
      info(`  files:     ${result.fileCount}`);
      info(`  project:   ${result.projectRoot}`);
      info(`  product:   ${result.product ?? 'default'}`);
      info(`  targets:   ${result.target ?? 'all'}`);
      for (const update of result.updates) {
        info(`  module:    ${update.module.name}`);
        info(`  files:     ${update.fileCount}`);
        info(`  config:    ${update.configPath}`);
      }
    });
    if (global.dryRun && plan) {
      printGenerationPlan(plan, projectRoot, options.target);
    }
    return ExitCode.SUCCESS;
  } catch (error) {
    if (
      error instanceof interopConfigAbility.InteropConfigRuleError ||
      error instanceof projectAbility.ConfigRuleError
    ) {
      throw new ConfigError(error.message, error.hint);
    }
    throw error;
  }
}

export const runAdd = withRunLog(
  withProgress(addCommand, (options) =>
    options.generate ? 'Updating configuration and generating declarations' : 'Updating configuration',
  ),
);
export type { AddOptions };
