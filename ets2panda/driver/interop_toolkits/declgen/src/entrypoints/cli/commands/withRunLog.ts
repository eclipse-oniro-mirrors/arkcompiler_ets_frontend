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

import * as cacheManagement from '../../../abilities/cache-management';
import { requireProjectRoot } from '../context';
import type { GlobalFlags, RunContext } from '../context';
import { startRunLog } from '../runlog';

/** Wraps a command with project-root validation and per-run log initialization. */
export function withRunLog<Options extends { readonly projectDir?: string }, Result>(
  handler: (options: Options, context: RunContext, global: GlobalFlags, projectRoot: string) => Result,
): (options: Options, context: RunContext, global: GlobalFlags) => Result {
  return (options, context, global) => {
    const projectRoot = requireProjectRoot(context, options.projectDir);
    startRunLog(cacheManagement.resolveCacheLocation(projectRoot));
    return handler(options, context, global, projectRoot);
  };
}
