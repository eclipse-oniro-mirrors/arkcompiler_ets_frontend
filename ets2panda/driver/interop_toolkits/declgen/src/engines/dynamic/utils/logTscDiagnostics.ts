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
 * tsc diagnostics → canonical Diagnostic conversion. tsc failures are
 * SOURCE-level (ID1): the .ts inputs are wrong. The compiler layer has no
 * engine access, so callers either report these through the stage context's
 * engine (when one is reachable) or carry them on a thrown error for the
 * boundary to bridge (fromError). The text logger form is gone.
 */

import * as ts from 'ohos-typescript';

import type { Diagnostic } from '../../../diagnostics';
import { TSC_DIAGNOSTIC } from '../../../diagnostics/codes.generated';
import type { CodeEntry } from '../../../diagnostics/codeEntry';

const SUPPRESSED_DIAGNOSTIC_CODES = new Set<number>([
  2688, // Cannot find type definition file for '...'
]);

const entry: CodeEntry = TSC_DIAGNOSTIC as CodeEntry;

/** Convert tsc diagnostics into canonical Diagnostics (ID1 source domain). */
export function tscDiagnosticsToDiagnostics(diagnostics: readonly ts.Diagnostic[]): Diagnostic[] {
  const result: Diagnostic[] = [];
  for (const diagnostic of diagnostics) {
    if (SUPPRESSED_DIAGNOSTIC_CODES.has(diagnostic.code)) {
      continue;
    }
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
    let range: Diagnostic['range'];
    if (diagnostic.file !== undefined && diagnostic.start !== undefined) {
      const { line, character } = ts.getLineAndCharacterOfPosition(diagnostic.file, diagnostic.start);
      range = { fileName: diagnostic.file.fileName, line: line + 1, column: character + 1, start: diagnostic.start };
    }
    result.push({
      code: entry.code,
      name: entry.name,
      severity: diagnostic.category === ts.DiagnosticCategory.Error ? 'error' : 'warning',
      category: entry.category,
      producer: entry.producer,
      message,
      range,
      metadata: { tscCode: diagnostic.code },
    });
  }
  return result;
}
