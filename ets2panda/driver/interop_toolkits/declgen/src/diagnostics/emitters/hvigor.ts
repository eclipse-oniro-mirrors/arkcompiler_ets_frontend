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
 * The hvigor sink: renders drained diagnostics through the injected hvigor
 * logger as LogData blocks. The declgen diagnostic code is already a valid
 * hvigor 8-digit code (120 = DECLGEN subsystem), so no mapping table is
 * needed — the code passes through directly.
 */

import { LogData, createHvigorLogger } from '@interop-toolkits/common';
import type { ILogger, LoggerGetter } from '@interop-toolkits/common';

import type { DiagnosticEmitter } from './emitter';
import type { EffectiveDiagnostic } from '../diagnostic';

/** The declgen subsystem code: digits 1-3 of every diagnostic code. */
export const SUBSYSTEM_CODE = '120';

/** Fallback hvigor code for unmapped diagnostics — never silent. */
const FALLBACK_HVIGOR_CODE = '12000001';

export function createHvigorSink(loggerGetter?: LoggerGetter): DiagnosticEmitter {
  const hvigorLogger: ILogger = createHvigorLogger(SUBSYSTEM_CODE, loggerGetter);
  return {
    emit(diagnostics: readonly unknown[]): void {
      for (const diagnostic of diagnostics) {
        emitOne(hvigorLogger, diagnostic as EffectiveDiagnostic);
      }
    },
  };
}

function emitOne(hvigorLogger: ILogger, diagnostic: EffectiveDiagnostic): void {
  // The declgen code IS the hvigor code: 120 + class + extension, 8 digits.
  const code = /^\d{8}$/.test(diagnostic.code) ? diagnostic.code : FALLBACK_HVIGOR_CODE;
  if (diagnostic.effectiveLevel === 'error') {
    hvigorLogger.printError(
      new LogData({
        code,
        description: diagnostic.message,
        cause: causeOf(diagnostic),
        position: positionOf(diagnostic),
        solutions: diagnostic.suggestion !== undefined ? [diagnostic.suggestion] : [],
      }),
    );
    return;
  }
  // Warnings/info are stringly on the hvigor side; a deliberate lossy channel.
  hvigorLogger.printWarn(formatText(diagnostic));
}

function causeOf(diagnostic: EffectiveDiagnostic): string {
  const cause = diagnostic.metadata?.cause;
  return typeof cause === 'string' ? cause : '';
}

function positionOf(diagnostic: EffectiveDiagnostic): string {
  const position = diagnostic.metadata?.position;
  if (typeof position === 'string' && position !== '') {
    return position;
  }
  if (diagnostic.range?.line !== undefined) {
    const column = diagnostic.range.column !== undefined ? `:${diagnostic.range.column}` : '';
    return `${diagnostic.range.fileName}:${diagnostic.range.line}${column}`;
  }
  return '';
}

function formatText(diagnostic: EffectiveDiagnostic): string {
  const location =
    diagnostic.range?.line !== undefined ? `${diagnostic.range.fileName}:${diagnostic.range.line}: ` : '';
  return `${location}${diagnostic.effectiveLevel} [${diagnostic.code}]: ${diagnostic.message}`;
}
