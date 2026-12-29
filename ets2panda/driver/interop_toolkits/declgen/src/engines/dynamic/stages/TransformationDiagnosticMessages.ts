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
 * The dynamic-side diagnostic factory: thin re-exports of the unified
 * registry entries (src/diagnostics, generated from
 * diagnostics/diagnostics.yaml). Produces canonical partials — everything
 * except `range` and `producer`, which reportDiagnostic fills from the node
 * and the stage stack. Call sites are unchanged because they reference the
 * factory method names.
 */

import {
  INTEROP_TAG_UNSUPPORTED_NODE_KIND,
  INTEROP_TAG_UNKNOWN_SUBCOMMAND,
  INTEROP_TAG_PARAM_MISSING_INDEX,
  INTEROP_TAG_PARAM_INVALID_INDEX,
  INTEROP_TAG_MISSING_TARGET_TYPE,
  NONINTEROP_UNEXPECTED_TOKENS,
  INTEROP_TAG_INVALID_TARGET_TYPE,
} from '../../../diagnostics/codes.generated';
import type { Diagnostic } from '../../../diagnostics';

/** What the factory produces: a canonical Diagnostic minus the call-site fields. */
export type DiagnosticPartial = Omit<Diagnostic, 'range' | 'producer'>;

/**
 * A callable that produces a DiagnosticPartial — parameter types flow from
 * the registry entry's message template, so call sites stay compile-time
 * checked.
 */
type DiagnosticFactory<Args extends unknown[]> = (...args: Args) => DiagnosticPartial;

function fromEntry<Args extends unknown[]>(entry: {
  code: string;
  name: string;
  severity: Diagnostic['severity'];
  category: string;
  message: (...args: Args) => string;
}): DiagnosticFactory<Args> {
  return (...args: Args) => ({
    code: entry.code,
    name: entry.name,
    severity: entry.severity,
    category: entry.category,
    message: entry.message(...args),
  });
}

export const DiagnosticMessages = {
  // Interop tags =========================================================
  /** @interop / @noninterop used on a node kind that doesn't support it */
  interopTagUnsupportedNodeKind: fromEntry(INTEROP_TAG_UNSUPPORTED_NODE_KIND),

  /** @interop has an unknown subcommand */
  interopTagUnknownSubcommand: fromEntry(INTEROP_TAG_UNKNOWN_SUBCOMMAND),

  /** @interop param is missing the index argument */
  interopTagParamMissingIndex: fromEntry(INTEROP_TAG_PARAM_MISSING_INDEX),

  /** @interop param index is not a valid non-negative integer */
  interopTagParamInvalidIndex: fromEntry(INTEROP_TAG_PARAM_INVALID_INDEX),

  /** @interop param/ret is missing the target type */
  interopTagMissingTargetType: fromEntry(INTEROP_TAG_MISSING_TARGET_TYPE),

  /** @noninterop has unexpected extra tokens */
  noninteropUnexpectedTokens: fromEntry(NONINTEROP_UNEXPECTED_TOKENS),

  /** @interop ret/param target type string is not a valid TypeScript type expression */
  interopTagInvalidTargetType: fromEntry(INTEROP_TAG_INVALID_TARGET_TYPE),
} as const;
