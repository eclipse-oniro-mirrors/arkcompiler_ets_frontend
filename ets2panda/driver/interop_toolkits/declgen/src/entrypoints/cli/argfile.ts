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
 * `@<argfile>` expansion, following the `javac @argfile` / `gcc @file`
 * convention: the file contains command-line arguments, and its contents are
 * inserted at the position of the `@` token before parsing.
 *
 * Quoting is defined by the tool, not by the host shell, so the same file
 * produces the same arguments on every platform.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

import { UsageError } from './errors';

const MAX_DEPTH = 16;

/** Expand every `@<argfile>` token in `argv`, recursively. */
export function expandArgs(argv: readonly string[], cwd: string): string[] {
  return expand(argv, cwd, 0, new Set<string>());
}

function expand(tokens: readonly string[], cwd: string, depth: number, stack: Set<string>): string[] {
  const result: string[] = [];

  for (const token of tokens) {
    if (token === '@') {
      throw new UsageError("empty argument file name '@'", "write './@name' to pass a literal path starting with '@'");
    }
    if (!token.startsWith('@')) {
      result.push(token);
      continue;
    }
    if (depth >= MAX_DEPTH) {
      throw new UsageError(`argument files are nested more than ${MAX_DEPTH} levels deep`, `check '${token.slice(1)}'`);
    }

    const name = token.slice(1);
    const resolved = path.resolve(cwd, name);
    const real = realPathOf(resolved);
    if (stack.has(real)) {
      throw new UsageError(`argument file cycle detected at '${name}'`);
    }

    let text: string;
    try {
      text = fs.readFileSync(real, 'utf8');
    } catch (err) {
      const reason = isMissing(err) ? 'file not found' : messageOf(err);
      throw new UsageError(`cannot read argument file '${name}': ${reason}`);
    }

    stack.add(real);
    try {
      result.push(...expand(tokenize(text, name), cwd, depth + 1, stack));
    } finally {
      stack.delete(real);
    }
  }

  return result;
}

function realPathOf(resolved: string): string {
  try {
    return fs.realpathSync(resolved);
  } catch {
    // Missing files are reported by the read below with the user-facing name.
    return resolved;
  }
}

/**
 * Split the file into argument tokens.
 *
 * - Tokens are separated by spaces, tabs and newlines (LF or CRLF).
 * - A `#` at the start of a token begins a comment running to end of line.
 * - `'...'` and `"..."` group a token; inside double quotes `\"` and `\\` are
 *   escapes.
 * - A leading byte order mark is ignored.
 */
export function tokenize(text: string, fileName: string): string[] {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const tokens: string[] = [];
  let index = 0;

  while (index < source.length) {
    index = skipWhitespace(source, index);
    if (index >= source.length) {
      break;
    }
    if (source[index] === '#') {
      while (index < source.length && source[index] !== '\n') {
        index++;
      }
      continue;
    }

    const token: string[] = [];
    while (index < source.length && !isWhitespace(source[index])) {
      const char = source[index];
      if (char === "'") {
        index = readSingleQuoted(source, index, fileName, token);
      } else if (char === '"') {
        index = readDoubleQuoted(source, index, fileName, token);
      } else {
        token.push(char);
        index++;
      }
    }
    tokens.push(token.join(''));
  }

  return tokens;
}

function isWhitespace(char: string): boolean {
  return char === ' ' || char === '\t' || char === '\n' || char === '\r' || char === '\f' || char === '\v';
}

function skipWhitespace(source: string, index: number): number {
  let current = index;
  while (current < source.length && isWhitespace(source[current])) {
    current++;
  }
  return current;
}

function readSingleQuoted(source: string, start: number, fileName: string, token: string[]): number {
  let index = start + 1;
  while (index < source.length && source[index] !== "'") {
    token.push(source[index]);
    index++;
  }
  if (index >= source.length) {
    throw new UsageError(`unterminated single quote in argument file '${fileName}'`);
  }
  return index + 1;
}

function readDoubleQuoted(source: string, start: number, fileName: string, token: string[]): number {
  let index = start + 1;
  while (index < source.length && source[index] !== '"') {
    const char = source[index];
    if (char === '\\' && (source[index + 1] === '"' || source[index + 1] === '\\')) {
      token.push(source[index + 1]);
      index += 2;
      continue;
    }
    token.push(char);
    index++;
  }
  if (index >= source.length) {
    throw new UsageError(`unterminated double quote in argument file '${fileName}'`);
  }
  return index + 1;
}

function isMissing(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === 'ENOENT';
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
