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

import * as common from '@interop-toolkits/common';
import type { Diagnostic } from './diagnostic';

/** A configured interop entry points at a module without an interop configuration. */
export class SentinelNotConfiguredError extends common.errors.UserError {
  constructor(err: common.errors.ErrorMessage) {
    super(err);
  }
}

/**
 * A worker task failed. A pure signal: the diagnostic payloads live in the
 * run's DiagnosticEngine (worker reports + orchestration failures); the
 * boundary drains the engine and decides rendering and the exit code.
 */
export class WorkerTaskFailure extends Error {
  constructor(public readonly failures: readonly Diagnostic[] = []) {
    super('One or more declaration generation tasks failed');
    this.name = 'WorkerTaskFailure';
  }
}
