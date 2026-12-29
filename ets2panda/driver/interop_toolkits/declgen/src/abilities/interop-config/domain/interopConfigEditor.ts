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

import JSON5 from 'json5';
import type * as common from '@interop-toolkits/common';

export type InteropEntryAdditions = NonNullable<common.interopConfig.InteropConfigFile['interopEntries']>;

interface PrimitiveNode {
  readonly kind: 'primitive';
  readonly start: number;
  readonly end: number;
}

interface PropertyNode {
  readonly key: string;
  readonly keyStart: number;
  readonly value: JsonNode;
}

interface ObjectNode {
  readonly kind: 'object';
  readonly start: number;
  readonly close: number;
  readonly end: number;
  readonly members: readonly PropertyNode[];
  readonly trailingComma: boolean;
}

interface ArrayNode {
  readonly kind: 'array';
  readonly start: number;
  readonly close: number;
  readonly end: number;
  readonly items: readonly JsonNode[];
  readonly trailingComma: boolean;
}

type JsonNode = PrimitiveNode | ObjectNode | ArrayNode;
type ContainerNode = ObjectNode | ArrayNode;

interface TextEdit {
  readonly offset: number;
  readonly text: string;
  readonly priority: number;
}

interface PropertyAddition {
  readonly key: string;
  readonly value: unknown;
}

/** Adds only missing fields and array items, leaving every existing character untouched. */
export function updateInteropConfigContent(content: string, additions: InteropEntryAdditions): string {
  if (Object.keys(additions).length === 0) {
    return content;
  }

  const root = asObject(new Json5Parser(content).parse());
  const edits: TextEdit[] = [];
  const newline = detectNewline(content);
  merge(root, { interopEntries: additions });
  return applyEdits(content, edits);

  function merge(object: ObjectNode, fields: object): void {
    const missing: PropertyAddition[] = [];
    for (const [key, value] of Object.entries(fields)) {
      const property = findProperty(object, key);
      if (property === undefined) {
        missing.push({ key, value });
      } else if (isFileList(value)) {
        appendItems(content, asArray(property.value), value, edits, newline);
      } else {
        merge(asObject(property.value), value);
      }
    }
    appendProperties(content, object, missing, edits, newline);
  }
}

function isFileList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function appendProperties(
  content: string,
  object: ObjectNode,
  properties: readonly PropertyAddition[],
  edits: TextEdit[],
  newline: string,
): void {
  if (properties.length === 0) {
    return;
  }
  appendToContainer(content, object, properties, edits, newline, (property, multiline, indent) => {
    const value = multiline
      ? serialize(property.value, true).replace(/\n/g, `${newline}${indent}`)
      : serialize(property.value);
    return `${multiline ? indent : ''}${serialize(property.key)}: ${value}`;
  });
}

function appendItems(
  content: string,
  array: ArrayNode,
  items: readonly string[],
  edits: TextEdit[],
  newline: string,
): void {
  if (items.length === 0) {
    return;
  }
  appendToContainer(content, array, items, edits, newline, (item, multiline, indent) => {
    return `${multiline ? indent : ''}${serialize(item)}`;
  });
}

function appendToContainer<T>(
  content: string,
  container: ContainerNode,
  values: readonly T[],
  edits: TextEdit[],
  newline: string,
  render: (value: T, multiline: boolean, indent: string) => string,
): void {
  const existingStarts =
    container.kind === 'object'
      ? container.members.map((member) => member.keyStart)
      : container.items.map((item) => item.start);
  const lastValue =
    container.kind === 'object'
      ? container.members[container.members.length - 1]?.value
      : container.items[container.items.length - 1];
  const hasExisting = existingStarts.length > 0;
  if (lastValue !== undefined && !container.trailingComma) {
    edits.push({ offset: lastValue.end, text: ',', priority: 0 });
  }

  const insertionOffset = trailingHorizontalWhitespaceStart(content, container.close);
  const multiline = /[\r\n]/.test(content.slice(container.start + 1, container.close));
  const closingIndent = content.slice(insertionOffset, container.close);
  const itemIndent = indentationOf(existingStarts[existingStarts.length - 1], content) ?? `${closingIndent}  `;
  if (!multiline) {
    const leadingSpace =
      hasExisting || insertionOffset > container.start + 1 || container.close > insertionOffset ? ' ' : '';
    const trailingComma = hasExisting && container.trailingComma ? ',' : '';
    edits.push({
      offset: insertionOffset,
      text: `${leadingSpace}${values.map((value) => render(value, false, '')).join(', ')}${trailingComma}`,
      priority: 1,
    });
    return;
  }

  const previousEnd = lastValue?.end ?? container.start + 1;
  const leadingNewline = /[\r\n]/.test(content.slice(previousEnd, insertionOffset)) ? '' : newline;
  const trailingComma = hasExisting && container.trailingComma ? ',' : '';
  edits.push({
    offset: insertionOffset,
    text: `${leadingNewline}${values.map((value) => render(value, true, itemIndent)).join(`,${newline}`)}${trailingComma}${newline}`,
    priority: 1,
  });
}

function applyEdits(content: string, edits: readonly TextEdit[]): string {
  let updated = content;
  const ordered = [...edits].sort((left, right) => right.offset - left.offset || right.priority - left.priority);
  for (const edit of ordered) {
    updated = `${updated.slice(0, edit.offset)}${edit.text}${updated.slice(edit.offset)}`;
  }
  return updated;
}

function trailingHorizontalWhitespaceStart(content: string, close: number): number {
  let offset = close;
  while (offset > 0 && (content[offset - 1] === ' ' || content[offset - 1] === '\t')) {
    offset--;
  }
  return offset;
}

function indentationOf(offset: number | undefined, content: string): string | undefined {
  if (offset === undefined) {
    return undefined;
  }
  const lineStart = Math.max(content.lastIndexOf('\n', offset - 1), content.lastIndexOf('\r', offset - 1)) + 1;
  const prefix = content.slice(lineStart, offset);
  return /^[\t ]*$/.test(prefix) ? prefix : undefined;
}

function detectNewline(content: string): string {
  return /\r\n/.exec(content)?.[0] ?? /\n|\r/.exec(content)?.[0] ?? '\n';
}

function findProperty(object: ObjectNode, key: string): PropertyNode | undefined {
  for (let index = object.members.length - 1; index >= 0; index--) {
    const member = object.members[index];
    if (member?.key === key) {
      return member;
    }
  }
  return undefined;
}

function asObject(node: JsonNode): ObjectNode {
  if (node.kind !== 'object') {
    throw new Error('Expected an object in the validated interop configuration.');
  }
  return node;
}

function asArray(node: JsonNode): ArrayNode {
  if (node.kind !== 'array') {
    throw new Error('Expected an array in the validated interop configuration.');
  }
  return node;
}

function serialize(value: unknown, pretty = false): string {
  const serialized = JSON.stringify(value, null, pretty ? 2 : undefined);
  if (serialized === undefined) {
    throw new Error('Cannot serialize an interop configuration addition.');
  }
  return serialized;
}

/** A location-preserving reader for the already validated JSON5 document. */
class Json5Parser {
  private position = 0;

  public constructor(private readonly content: string) {}

  public parse(): JsonNode {
    this.skipTrivia();
    const value = this.parseValue();
    this.skipTrivia();
    return value;
  }

  private parseValue(): JsonNode {
    const char = this.content[this.position];
    if (char === '{') {
      return this.parseObject();
    }
    if (char === '[') {
      return this.parseArray();
    }
    return this.parsePrimitive();
  }

  private parseObject(): ObjectNode {
    const start = this.position;
    this.position++;
    this.skipTrivia();
    const members: PropertyNode[] = [];
    let trailingComma = false;
    while (this.position < this.content.length) {
      if (this.content[this.position] === '}') {
        const close = this.position++;
        return { kind: 'object', start, close, end: this.position, members, trailingComma };
      }
      const keyStart = this.position;
      const key = this.parseKey();
      this.skipTrivia();
      this.expect(':');
      this.skipTrivia();
      const value = this.parseValue();
      const member = { key, keyStart, value };
      members.push(member);
      trailingComma = false;
      this.skipTrivia();
      if (this.content[this.position] === ',') {
        this.position++;
        trailingComma = true;
        this.skipTrivia();
      } else if (this.content[this.position] !== '}') {
        throw this.unexpected('object property separator');
      }
    }
    throw this.unexpected('object closing brace');
  }

  private parseArray(): ArrayNode {
    const start = this.position;
    this.position++;
    this.skipTrivia();
    const items: JsonNode[] = [];
    let trailingComma = false;
    while (this.position < this.content.length) {
      if (this.content[this.position] === ']') {
        const close = this.position++;
        return { kind: 'array', start, close, end: this.position, items, trailingComma };
      }
      items.push(this.parseValue());
      trailingComma = false;
      this.skipTrivia();
      if (this.content[this.position] === ',') {
        this.position++;
        trailingComma = true;
        this.skipTrivia();
      } else if (this.content[this.position] !== ']') {
        throw this.unexpected('array item separator');
      }
    }
    throw this.unexpected('array closing bracket');
  }

  private parsePrimitive(): PrimitiveNode {
    const start = this.position;
    if (this.content[this.position] === "'" || this.content[this.position] === '"') {
      this.scanString();
    } else {
      while (
        this.position < this.content.length &&
        ![',', ']', '}'].includes(this.content[this.position] as string) &&
        !/\s/.test(this.content[this.position] as string) &&
        !this.startsComment()
      ) {
        this.position++;
      }
    }
    if (this.position === start) {
      throw this.unexpected('value');
    }
    return { kind: 'primitive', start, end: this.position };
  }

  private parseKey(): string {
    const start = this.position;
    if (this.content[this.position] === "'" || this.content[this.position] === '"') {
      this.scanString();
      return JSON5.parse(this.content.slice(start, this.position)) as string;
    }
    while (
      this.position < this.content.length &&
      this.content[this.position] !== ':' &&
      !/\s/.test(this.content[this.position] as string) &&
      !this.startsComment()
    ) {
      this.position++;
    }
    const raw = this.content.slice(start, this.position);
    const parsed = JSON5.parse(`{${raw}:0}`) as object;
    return Object.keys(parsed)[0] ?? raw;
  }

  private scanString(): void {
    const quote = this.content[this.position++];
    while (this.position < this.content.length) {
      const char = this.content[this.position++];
      if (char === '\\') {
        if (this.content[this.position] === '\r' && this.content[this.position + 1] === '\n') {
          this.position += 2;
        } else {
          this.position++;
        }
      } else if (char === quote) {
        return;
      }
    }
    throw this.unexpected('string closing quote');
  }

  private skipTrivia(): void {
    while (this.position < this.content.length) {
      if (/\s/.test(this.content[this.position] as string)) {
        this.position++;
      } else if (this.content.startsWith('//', this.position)) {
        const lineEnd = /[\r\n]/.exec(this.content.slice(this.position + 2));
        this.position = lineEnd === null ? this.content.length : this.position + 2 + lineEnd.index;
      } else if (this.content.startsWith('/*', this.position)) {
        const commentEnd = this.content.indexOf('*/', this.position + 2);
        this.position = commentEnd < 0 ? this.content.length : commentEnd + 2;
      } else {
        return;
      }
    }
  }

  private startsComment(): boolean {
    return this.content.startsWith('//', this.position) || this.content.startsWith('/*', this.position);
  }

  private expect(char: string): void {
    if (this.content[this.position] !== char) {
      throw this.unexpected(`"${char}"`);
    }
    this.position++;
  }

  private unexpected(expected: string): Error {
    return new Error(`Expected ${expected} at offset ${this.position} in the validated interop configuration.`);
  }
}
