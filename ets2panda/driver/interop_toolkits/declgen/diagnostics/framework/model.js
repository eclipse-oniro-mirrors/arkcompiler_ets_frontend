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
 * The registry source model: the in-memory shape of
 * diagnostics/diagnostics.yaml. Shared by the validator and the TS
 * generator. Plain JS on purpose — this is a build-time tool whose failure
 * mode is the `generate` command itself, not runtime code.
 */

'use strict';

/** Placeholder names used in a message template: `Task {taskId}` → ['taskId']. */
function placeholdersOf(message) {
  const result = [];
  const pattern = /\{([a-zA-Z][a-zA-Z0-9]*)\}/g;
  let match = pattern.exec(message);
  while (match !== null) {
    if (!result.includes(match[1])) {
      result.push(match[1]);
    }
    match = pattern.exec(message);
  }
  return result;
}

/**
 * Normalize the `params` field. The YAML accepts two shapes:
 *   params: [{name: taskId, type: string}]      — explicit
 *   params: [taskId: string]                    — flow mapping (compact form)
 * js-yaml parses the compact form into single-pair objects.
 */
function normalizeParams(raw) {
  if (raw === undefined || raw === null) {
    return [];
  }
  if (!Array.isArray(raw)) {
    throw new Error('params must be a list');
  }
  return raw.map((item) => {
    if (typeof item === 'object' && item !== null) {
      const record = item;
      if ('name' in record && 'type' in record) {
        return { name: String(record.name), type: record.type };
      }
      const pairs = Object.entries(record);
      if (pairs.length === 1) {
        const [name, type] = pairs[0];
        return { name, type };
      }
      throw new Error(`params item must have exactly one name:type pair, got ${pairs.length}`);
    }
    throw new Error(`unsupported params item: ${JSON.stringify(item)}`);
  });
}

/** Normalize one raw entry from YAML into the registry-entry shape. */
function normalizeEntry(raw) {
  return {
    name: String(raw.name),
    code: String(raw.code),
    severity: raw.severity,
    category: String(raw.category),
    producer: String(raw.producer),
    message: String(raw.message),
    params: normalizeParams(raw.params),
    suggestion: raw.suggestion !== undefined ? String(raw.suggestion) : undefined,
    comment: raw.comment !== undefined ? String(raw.comment) : undefined,
  };
}

/** Normalize the whole parsed YAML document. */
function normalizeRegistry(raw) {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('registry root must be a mapping');
  }
  if (!Array.isArray(raw.entries)) {
    throw new Error('registry must have an entries list');
  }
  const graveyardRaw = Array.isArray(raw.graveyard) ? raw.graveyard : [];
  return {
    entries: raw.entries.map((entry) => normalizeEntry(entry)),
    // The graveyard is the retired IDENTITY only: code + name. Context
    // (why/when/successor) lives in YAML comments next to the entry —
    // the runtime only needs to recognize and refuse.
    graveyard: graveyardRaw.map((grave) => ({
      code: String(grave.code),
      name: String(grave.name),
    })),
  };
}

module.exports = { normalizeEntry, normalizeParams, normalizeRegistry, placeholdersOf };
