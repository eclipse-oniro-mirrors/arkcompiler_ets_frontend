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
import type { GenerationPlanOptions } from '../../../workflows/generate';
import type { GlobalFlags, RunContext } from '../context';
import { ConfigError, ExitCode } from '../errors';
import * as projectAbility from '../../../abilities/project';
import * as cacheManagement from '../../../abilities/cache-management';
import { printGenerationPlan } from '../presenters/generationPlan';

export interface GenOption extends GenerationPlanOptions {
  readonly entryModule: string;
  readonly projectDir?: string;
  readonly diagnosticRules?: readonly string[];
}

async function runGenerate(
  options: GenOption,
  context: RunContext,
  global: GlobalFlags,
  projectRoot: string,
): Promise<ExitCode> {
  const workflow = createGenerationWorkflow(cacheManagement.resolveCacheLocation(projectRoot), context.diagnostics);
  try {
    const plan = await workflow.run(projectRoot, options, { entryModule: options.entryModule }, global.dryRun);
    if (global.dryRun) {
      printGenerationPlan(plan, projectRoot, options.target, options.diagnosticRules);
    }
    return ExitCode.SUCCESS;
  } catch (error) {
    if (error instanceof projectAbility.ConfigRuleError) {
      throw new ConfigError(error.message, error.hint);
    }
    throw error;
  }
}

export const runGen = withRunLog(withProgress(runGenerate, 'Generating declarations'));
