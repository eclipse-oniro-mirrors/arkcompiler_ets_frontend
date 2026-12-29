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
 * The CLI emitter: renders drained diagnostics to stderr, message-first
 * (2026-11-04 format ruling):
 *
 *   <level> [code]: <message>[ (was <native>)][. At <file:line:col>]
 *     hint: <suggestion>
 *     note: <message>[. At <file:line:col>]
 *
 * A location the message already carries verbatim is not appended (the
 * manifest loaders quote the path in "Cannot find '<path>'" and friends).
 * The registry name is deliberately not rendered: the code identifies the
 * diagnostic, and severity-rule specs accept codes and categories as well
 * as names. Self-contained colour handling (same conventions as the CLI
 * presentation layer: TTY-only, NO_COLOR / CLICOLOR_FORCE honoured) — this
 * module must not import from src/cli to keep the dependency direction
 * one-way.
 */

import type { DiagnosticEmitter } from './emitter';
import type { EffectiveDiagnostic } from '../diagnostic';

const CODES = {
  reset: '\u001b[0m',
  red: '\u001b[31m',
  yellow: '\u001b[33m',
  dim: '\u001b[2m',
} as const;

export function createCliEmitter(stream: NodeJS.WriteStream = process.stderr): DiagnosticEmitter {
  return {
    emit(diagnostics: readonly EffectiveDiagnostic[]): void {
      for (const diagnostic of diagnostics) {
        emitOne(stream, diagnostic);
      }
    },
  };
}

function emitOne(stream: NodeJS.WriteStream, diagnostic: EffectiveDiagnostic): void {
  const paint = colorEnabled(stream)
    ? (color: keyof typeof CODES, text: string): string => `${CODES[color]}${text}${CODES.reset}`
    : (_color: keyof typeof CODES, text: string): string => text;
  const level = diagnostic.effectiveLevel;
  const color = level === 'error' ? 'red' : 'yellow';
  const wasNotePlain = diagnostic.overridden ? ` (was ${diagnostic.severity})` : '';
  const wasNote = diagnostic.overridden ? ` ${paint('dim', `(was ${diagnostic.severity})`)}` : '';
  // The location trails the sentence; punctuation is decided on the plain
  // text (painted segments end in escape codes, not in sentence enders).
  const at = diagnostic.range !== undefined ? atClause(`${diagnostic.message}${wasNotePlain}`, diagnostic.range) : '';
  stream.write(`${paint(color, `${level} [${diagnostic.code}]`)}: ${diagnostic.message}${wasNote}${at}\n`);
  if (diagnostic.suggestion !== undefined) {
    stream.write(`  ${paint('dim', `hint: ${diagnostic.suggestion}`)}\n`);
  }
  for (const related of diagnostic.related ?? []) {
    const relatedAt = related.range !== undefined ? atClause(related.message, related.range) : '';
    stream.write(`  ${paint('dim', `note: ${related.message}${relatedAt}`)}\n`);
  }
}

/**
 * The trailing location clause: ". At <file:line:col>", sentence-safe.
 * A location the sentence already carries verbatim is not repeated: the
 * manifest loaders embed the path in their messages ("Cannot find '<path>'",
 * "Cannot parse '<path>' …"), so appending it again would show the same
 * file twice on one line.
 */
function atClause(sentence: string, range: { fileName: string; line?: number; column?: number }): string {
  const location = formatRange(range);
  if (sentence.includes(location)) {
    return '';
  }
  const dot = /[.!?]$/.test(sentence) ? '' : '.';
  return `${dot} At ${location}`;
}

function formatRange(range: { fileName: string; line?: number; column?: number }): string {
  if (range.line === undefined) {
    return range.fileName;
  }
  const column = range.column !== undefined ? `:${range.column}` : '';
  return `${range.fileName}:${range.line}${column}`;
}

function colorEnabled(stream: NodeJS.WriteStream): boolean {
  const force = process.env.CLICOLOR_FORCE;
  if (force !== undefined && force !== '' && force !== '0') {
    return true;
  }
  const noColor = process.env.NO_COLOR;
  if (noColor !== undefined && noColor !== '') {
    return false;
  }
  if (process.env.TERM === 'dumb') {
    return false;
  }
  return Boolean(stream.isTTY);
}
