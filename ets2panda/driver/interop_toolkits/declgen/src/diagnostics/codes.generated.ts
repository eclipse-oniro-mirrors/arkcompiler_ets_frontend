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
 * AUTO-GENERATED from diagnostics/diagnostics.yaml — DO NOT EDIT.
 * Regenerate with: node diagnostics/framework/cli.js generate
 */

import { def } from './codeEntry';
import type { CodeEntry, GraveyardEntry } from './codeEntry';

export const DECLGEN_INTERNAL_ERROR = def(
  '12000001',
  'declgen-internal-error',
  'error',
  'internal',
  'runner',
  (description: string) => `${description}`,
);

export const INVALID_INTEROP_CONFIG = def(
  '12003001',
  'invalid-interop-config',
  'error',
  'interop-config',
  'runner',
  (description: string) => `${description}`,
);

export const UNMAPPED_USER_ERROR = def(
  '12000002',
  'unmapped-user-error',
  'error',
  'internal',
  'runner',
  (description: string) => `unmapped user error: ${description}`,
);

export const UNEXPECTED_ERROR = def(
  '12000003',
  'unexpected-error',
  'error',
  'internal',
  'runner',
  (message: string) => `internal error: ${message}`,
);

export const WORKER_TASK_TIMEOUT = def(
  '12006001',
  'worker-task-timeout',
  'error',
  'worker',
  'static:worker',
  (description: string) => `${description}`,
  { suggestion: 'The worker exceeded its timeout; the task was dropped.' },
);

export const WORKER_PROCESS_FAILED = def(
  '12008001',
  'worker-process-failed',
  'error',
  'worker',
  'static:worker',
  (description: string) => `${description}`,
);

export const INVALID_PROJECT_MODEL = def(
  '12003002',
  'invalid-project-model',
  'error',
  'project-model',
  'project-model',
  (description: string) => `${description}`,
  { suggestion: 'Fix the reported project file, then re-run.' },
);

export const INTEROP_TAG_UNSUPPORTED_NODE_KIND = def(
  '12005001',
  'interop-tag-unsupported-node-kind',
  'error',
  'interop-tags',
  'dynamic:interop-tags',
  (tagName: string, nodeKind: string) => `@${tagName} is not supported on ${nodeKind}.`,
);

export const INTEROP_TAG_UNKNOWN_SUBCOMMAND = def(
  '12005002',
  'interop-tag-unknown-subcommand',
  'error',
  'interop-tags',
  'dynamic:interop-tags',
  (subcommand: string) => `Unknown @interop subcommand "${subcommand}".`,
);

export const INTEROP_TAG_PARAM_MISSING_INDEX = def(
  '12005003',
  'interop-tag-param-missing-index',
  'error',
  'interop-tags',
  'dynamic:interop-tags',
  () => `@interop param requires an argument index, e.g. "@interop param 0 string".`,
);

export const INTEROP_TAG_PARAM_INVALID_INDEX = def(
  '12005004',
  'interop-tag-param-invalid-index',
  'error',
  'interop-tags',
  'dynamic:interop-tags',
  (raw: string) => `@interop param index "${raw}" is not a valid non-negative integer.`,
);

export const INTEROP_TAG_MISSING_TARGET_TYPE = def(
  '12005005',
  'interop-tag-missing-target-type',
  'error',
  'interop-tags',
  'dynamic:interop-tags',
  (subcommand: string) => `@interop ${subcommand} requires a target type, e.g. "@interop ${subcommand} string".`,
);

export const NONINTEROP_UNEXPECTED_TOKENS = def(
  '12005006',
  'noninterop-unexpected-tokens',
  'warning',
  'interop-tags',
  'dynamic:interop-tags',
  (extra: string) => `@noninterop does not take arguments; unexpected tokens: "${extra}".`,
);

export const INTEROP_TAG_INVALID_TARGET_TYPE = def(
  '12005007',
  'interop-tag-invalid-target-type',
  'error',
  'interop-tags',
  'dynamic:interop-tags',
  (typeStr: string) => `@interop target type "${typeStr}" is not a valid type expression.`,
);

export const TSC_DIAGNOSTIC = def(
  '12005008',
  'tsc-diagnostic',
  'error',
  'tsc',
  'dynamic:tsc',
  (message: string) => `${message}`,
);

export const STATIC_SOURCE_GENERATION_FAILED = def(
  '12005009',
  'static-source-generation-failed',
  'error',
  'static-generation',
  'static:worker',
  (description: string) => `${description}`,
);

export const ENTRIES: readonly CodeEntry[] = [
  DECLGEN_INTERNAL_ERROR as CodeEntry,
  INVALID_INTEROP_CONFIG as CodeEntry,
  UNMAPPED_USER_ERROR as CodeEntry,
  UNEXPECTED_ERROR as CodeEntry,
  WORKER_TASK_TIMEOUT as CodeEntry,
  WORKER_PROCESS_FAILED as CodeEntry,
  INVALID_PROJECT_MODEL as CodeEntry,
  INTEROP_TAG_UNSUPPORTED_NODE_KIND as CodeEntry,
  INTEROP_TAG_UNKNOWN_SUBCOMMAND as CodeEntry,
  INTEROP_TAG_PARAM_MISSING_INDEX as CodeEntry,
  INTEROP_TAG_PARAM_INVALID_INDEX as CodeEntry,
  INTEROP_TAG_MISSING_TARGET_TYPE as CodeEntry,
  NONINTEROP_UNEXPECTED_TOKENS as CodeEntry,
  INTEROP_TAG_INVALID_TARGET_TYPE as CodeEntry,
  TSC_DIAGNOSTIC as CodeEntry,
  STATIC_SOURCE_GENERATION_FAILED as CodeEntry,
];

export const GRAVEYARD: readonly GraveyardEntry[] = [];
