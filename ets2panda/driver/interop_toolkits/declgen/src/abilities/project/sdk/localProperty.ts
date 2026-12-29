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
import * as fs from 'node:fs';

export class LocalProperty {
  private readonly properties: Map<string, string>;

  constructor(filePath: string) {
    if (!fs.existsSync(filePath)) {
      throw new Error(`Property file not found: ${filePath}`);
    }
    this.properties = parseProperties(fs.readFileSync(filePath, 'utf-8'));
  }

  getProperty(key: string): string | undefined {
    return this.properties.get(key);
  }
}

export class PropertiesParseError extends SyntaxError {
  readonly logicalStartLine: number;

  constructor(message: string, logicalStartLine: number) {
    super(`${message} (property starts at line ${logicalStartLine})`);
    this.name = 'PropertiesParseError';
    this.logicalStartLine = logicalStartLine;
  }
}

interface LogicalLine {
  text: string;
  startLine: number;
}

function isWhitespace(char: string): boolean {
  return char === ' ' || char === '\t' || char === '\f';
}

function* logicalLines(source: string): Generator<LogicalLine> {
  let parts: string[] = [];
  let accumulatedLength = 0;
  let startLine = 1;
  let physicalLine = 0;

  const pattern = /([^\r\n]*)(\r\n|\r|\n|$)/g;

  for (const match of source.matchAll(pattern)) {
    if (match[0] === '') {
      break;
    }

    physicalLine++;
    const raw = match[1]!;
    const terminator = match[2]!;
    const part = raw.replace(/^[ \t\f]+/, '');

    if (accumulatedLength === 0) {
      if (part === '' || part.startsWith('#') || part.startsWith('!')) {
        parts = [];
        continue;
      }
      startLine = physicalLine;
    }

    let backslashes = 0;
    for (let i = part.length - 1; i >= 0; i--) {
      if (part.charAt(i) !== '\\') {
        break;
      }
      backslashes++;
    }

    const continued = backslashes % 2 === 1;
    const fragment = continued ? part.slice(0, -1) : part;
    parts.push(fragment);
    accumulatedLength += fragment.length;

    const endOffset = match.index! + match[0].length;
    const hasFollowingInput = terminator !== '' && endOffset < source.length;

    if (continued && hasFollowingInput) {
      continue;
    }

    yield { text: parts.join(''), startLine };
    parts = [];
    accumulatedLength = 0;
  }

  if (accumulatedLength > 0) {
    yield { text: parts.join(''), startLine };
  }
}

function unescapeProperty(raw: string, startLine: number, field: 'key' | 'value'): string {
  const output: string[] = [];

  for (let i = 0; i < raw.length; i++) {
    const char = raw.charAt(i);

    if (char !== '\\') {
      output.push(char);
      continue;
    }

    i++;

    if (i >= raw.length) {
      break;
    }

    const escaped = raw.charAt(i);

    switch (escaped) {
      case 't':
        output.push('\t');
        break;
      case 'n':
        output.push('\n');
        break;
      case 'r':
        output.push('\r');
        break;
      case 'f':
        output.push('\f');
        break;
      case 'u': {
        const hex = raw.slice(i + 1, i + 5);

        if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
          throw new PropertiesParseError(`Invalid Unicode escape in ${field}: expected four hex digits`, startLine);
        }

        output.push(String.fromCharCode(Number.parseInt(hex, 16)));
        i += 4;
        break;
      }
      default:
        output.push(escaped);
    }
  }

  return output.join('');
}

function parseEntry(text: string, startLine: number): [string, string] {
  let keyEnd = 0;
  while (keyEnd < text.length) {
    const char = text.charAt(keyEnd);
    if (char === '\\') {
      keyEnd += 2;
      continue;
    }
    if (char === '=' || char === ':' || isWhitespace(char)) {
      break;
    }

    keyEnd++;
  }

  let valueStart = keyEnd;

  while (isWhitespace(text.charAt(valueStart))) {
    valueStart++;
  }

  if (text.charAt(valueStart) === '=' || text.charAt(valueStart) === ':') {
    valueStart++;
  }

  while (isWhitespace(text.charAt(valueStart))) {
    valueStart++;
  }

  return [
    unescapeProperty(text.slice(0, keyEnd), startLine, 'key'),
    unescapeProperty(text.slice(valueStart), startLine, 'value'),
  ];
}

function parseProperties(source: string): Map<string, string> {
  const result = new Map<string, string>();

  for (const { text, startLine } of logicalLines(source)) {
    const [key, value] = parseEntry(text, startLine);
    result.set(key, value);
  }

  return result;
}
