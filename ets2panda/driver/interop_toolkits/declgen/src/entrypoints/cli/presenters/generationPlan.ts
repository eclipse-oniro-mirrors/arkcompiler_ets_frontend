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

import type { GenerationPlan } from '../../../shared/generationPlan';
import * as cacheManagement from '../../../abilities/cache-management';
import { heading, info } from './output';

export function printGenerationPlan(
  plan: GenerationPlan,
  projectRoot: string,
  target: string | undefined,
  diagnosticRules?: readonly string[],
): void {
  info(heading('gen (dry-run)'));
  for (const entry of [...plan.entryModules, ...plan.entryFiles]) {
    info(`  entry:     ${entry}`);
  }
  info(`  product:   ${plan.product}`);
  info(`  sdk:       ${plan.sdk.layout.roots.dynamic.ohos}`);
  if (plan.sdk.layout.roots.dynamic.hms) {
    info(`  sdk hms:   ${plan.sdk.layout.roots.dynamic.hms}`);
  }
  info(`  targets:   ${target ?? 'all'}`);
  info(`  project:   ${projectRoot}`);
  info('  outputs:   project configuration');
  info(`  cache:     ${cacheManagement.resolveCacheLocation(projectRoot)}`);
  info('  cache use: incremental (read and write)');
  if (diagnosticRules !== undefined && diagnosticRules.length > 0) {
    info(`  severity:  ${diagnosticRules.join(', ')}`);
  }
}
