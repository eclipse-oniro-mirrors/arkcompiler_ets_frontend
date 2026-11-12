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
 * Output helpers.
 *
 * Contract: results go to stdout, diagnostics (progress, warnings, errors) go
 * to stderr. Colors are used only for a TTY, and `NO_COLOR` / `CLICOLOR_FORCE`
 * win over TTY detection.
 */

const RESET = '\u001b[0m';
const CODES = {
  bold: '\u001b[1m',
  dim: '\u001b[2m',
  red: '\u001b[31m',
  green: '\u001b[32m',
  yellow: '\u001b[33m',
  cyan: '\u001b[36m',
} as const;

export type Color = keyof typeof CODES;

let verboseLevel = 0;
let quietMode = false;

export function configureOutput(options: { verbose: number; quiet: boolean }): void {
  verboseLevel = options.verbose;
  quietMode = options.quiet;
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

function paint(stream: NodeJS.WriteStream, color: Color, text: string): string {
  if (!colorEnabled(stream)) {
    return text;
  }
  return `${CODES[color]}${text}${RESET}`;
}

/** Result line on stdout. Suppressed by `--quiet`. */
export function info(text = ''): void {
  if (quietMode) {
    return;
  }
  console.log(text);
}

/** Extra detail on stdout, only with `-v`. */
export function detail(text: string): void {
  if (quietMode || verboseLevel === 0) {
    return;
  }
  console.log(paint(process.stdout, 'dim', text));
}

/** Warning on stderr. Suppressed by `--quiet`. */
export function warn(text: string): void {
  if (quietMode) {
    return;
  }
  console.error(paint(process.stderr, 'yellow', `warning: ${text}`));
}

/** Error on stderr. Never suppressed. */
export function error(text: string): void {
  console.error(paint(process.stderr, 'red', `error: ${text}`));
}

/** Hint on stderr, printed under the error it belongs to. */
export function hint(text: string): void {
  console.error(paint(process.stderr, 'dim', `hint: ${text}`));
}

export function pathText(text: string): string {
  return paint(process.stdout, 'cyan', text);
}

export function heading(text: string): string {
  return paint(process.stdout, 'bold', text);
}

export function dim(text: string): string {
  return paint(process.stdout, 'dim', text);
}
