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
 * The registry validator. Enforces the lifecycle discipline mechanically:
 * code format, per-class next-in-sequence appending, duplicate detection,
 * placeholder↔params consistency, name uniqueness including the graveyard.
 *
 * Code format: 8-digit numeric.
 *   Digits 1-3: subsystem code (120 = DECLGEN)
 *   Digits 4-5: error class (00-08 builtin, 1x custom)
 *   Digits 6-8: extension serial (000 reserved, 001+ allocated)
 */

'use strict';

const { placeholdersOf } = require('./model');

const SUBSYSTEM_CODE = '120';
const CODE_PATTERN = /^\d{8}$/;
const VALID_CLASS_DIGITS = new Set([
  '00',
  '01',
  '02',
  '03',
  '04',
  '05',
  '06',
  '07',
  '08',
  '10',
  '11',
  '12',
  '13',
  '14',
  '15',
  '16',
  '17',
  '18',
  '19',
]);

function validate(registry) {
  const issues = [];
  const seenCodes = new Set();
  const seenNames = new Set();
  const nextSerial = {};

  validateGraveyard(registry.graveyard, issues, seenNames);
  for (const entry of registry.entries) {
    validateEntry(entry, { issues, seenCodes, seenNames, nextSerial });
  }
  return issues;
}

function validateGraveyard(graveyard, issues, seenNames) {
  for (const grave of graveyard) {
    if (!CODE_PATTERN.test(grave.code)) {
      issues.push({ entry: grave.name, message: `graveyard code '${grave.code}' is not a valid 8-digit code` });
    }
    if (seenNames.has(grave.name)) {
      issues.push({ entry: grave.name, message: `graveyard name '${grave.name}' is duplicated` });
    }
    seenNames.add(grave.name);
  }
}

function validateEntry(entry, context) {
  const { issues, seenCodes, seenNames, nextSerial } = context;
  const label = entry.name;
  validateName(entry, issues);
  const classDigits = validateCode(entry, issues);
  if (classDigits === undefined) {
    return;
  }
  validateIdentity(entry, issues, seenCodes, seenNames);
  validateSequence(entry, classDigits, issues, nextSerial);
  validateParameters(entry, issues);
}

function validateName(entry, issues) {
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(entry.name)) {
    issues.push({ entry: entry.name, message: `name '${entry.name}' is not kebab-case` });
  }
}

function validateCode(entry, issues) {
  if (!CODE_PATTERN.test(entry.code)) {
    issues.push({ entry: entry.name, message: `code '${entry.code}' does not match NNNNNNNN (8 digits)` });
    return undefined;
  }
  if (!entry.code.startsWith(SUBSYSTEM_CODE)) {
    issues.push({ entry: entry.name, message: `code '${entry.code}' does not start with subsystem ${SUBSYSTEM_CODE}` });
    return undefined;
  }
  const classDigits = entry.code.substring(3, 5);
  if (!VALID_CLASS_DIGITS.has(classDigits)) {
    issues.push({ entry: entry.name, message: `code '${entry.code}' has invalid class digits '${classDigits}'` });
    return undefined;
  }
  return classDigits;
}

function validateIdentity(entry, issues, seenCodes, seenNames) {
  if (seenCodes.has(entry.code)) {
    issues.push({ entry: entry.name, message: `code '${entry.code}' is duplicated` });
  }
  if (seenNames.has(entry.name)) {
    issues.push({ entry: entry.name, message: `name '${entry.name}' is duplicated (graveyard included)` });
  }
  seenCodes.add(entry.code);
  seenNames.add(entry.name);
}

function validateSequence(entry, classDigits, issues, nextSerial) {
  const serial = Number(entry.code.slice(5));
  const expected = nextSerial[classDigits] ?? 1;
  if (serial !== expected) {
    issues.push({
      entry: entry.name,
      message: `code '${entry.code}' is out of sequence for class ${classDigits}: expected ${SUBSYSTEM_CODE}${classDigits}${String(expected).padStart(3, '0')}`,
    });
    return;
  }
  nextSerial[classDigits] = serial + 1;
}

function validateParameters(entry, issues) {
  if (!['error', 'warning', 'info'].includes(entry.severity)) {
    issues.push({ entry: entry.name, message: `invalid severity '${entry.severity}'` });
  }
  const placeholders = placeholdersOf(entry.message);
  for (const placeholder of placeholders) {
    if (!entry.params.some((param) => param.name === placeholder)) {
      issues.push({ entry: entry.name, message: `placeholder '{${placeholder}}' has no params declaration` });
    }
  }
  for (const param of entry.params) {
    validateParameter(entry, param, placeholders, issues);
  }
}

function validateParameter(entry, param, placeholders, issues) {
  if (!placeholders.includes(param.name)) {
    issues.push({ entry: entry.name, message: `param '${param.name}' is declared but never used in the message` });
  }
  if (param.type !== 'string' && param.type !== 'number') {
    issues.push({ entry: entry.name, message: `param '${param.name}' has unsupported type '${param.type}'` });
  }
}

module.exports = { validate };
