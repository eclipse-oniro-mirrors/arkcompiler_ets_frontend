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
 * The TS generator: diagnostics/diagnostics.yaml → codes.generated.ts.
 * Deterministic output (stable ordering, fixed formatting) so that
 * `generate` twice is a no-op diff and `check` can diff for sync.
 *
 * Message templates: `{name}` placeholders map to template-literal
 * interpolations with the param type from the declaration — the generated
 * function signature is `(a: string, b: number) => string`, giving call
 * sites compile-time checking.
 */

'use strict';

function generateTs(registry) {
  const lines = [];
  lines.push('/*');
  lines.push(' * Copyright (c) 2026 Huawei Device Co., Ltd.');
  lines.push(' * Licensed under the Apache License, Version 2.0 (the "License");');
  lines.push(' * you may not use this file except in compliance with the License.');
  lines.push(' * You may obtain a copy of the License at');
  lines.push(' *');
  lines.push(' * http://www.apache.org/licenses/LICENSE-2.0');
  lines.push(' *');
  lines.push(' * Unless required by applicable law or agreed to in writing, software');
  lines.push(' * distributed under the License is distributed on an "AS IS" BASIS,');
  lines.push(' * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.');
  lines.push(' * See the License for the specific language governing permissions and');
  lines.push(' * limitations under the License.');
  lines.push(' */');
  lines.push('');
  lines.push('/*');
  lines.push(' * AUTO-GENERATED from diagnostics/diagnostics.yaml — DO NOT EDIT.');
  lines.push(' * Regenerate with: node diagnostics/framework/cli.js generate');
  lines.push(' */');
  lines.push('');
  lines.push("import { def } from './codeEntry';");
  lines.push("import type { CodeEntry, GraveyardEntry } from './codeEntry';");
  lines.push('');
  for (const entry of registry.entries) {
    if (entry.comment !== undefined) {
      lines.push(`// ${entry.comment.replace(/\n/g, '\n// ')}`);
    }
    lines.push(`export const ${constantName(entry.name)} = ${renderEntry(entry)};`);
    lines.push('');
  }
  lines.push('export const ENTRIES: readonly CodeEntry[] = [');
  for (const entry of registry.entries) {
    lines.push(`  ${constantName(entry.name)} as CodeEntry,`);
  }
  lines.push('];');
  lines.push('');
  lines.push('export const GRAVEYARD: readonly GraveyardEntry[] = [');
  for (const grave of registry.graveyard) {
    // Identity only: code + name. Context stays in the YAML comments.
    lines.push(`  { code: '${grave.code}', name: '${grave.name}' },`);
  }
  lines.push('];');
  lines.push('');
  return lines.join('\n');
}

function renderEntry(entry) {
  const params = entry.params.map(renderParam).join(', ');
  const template = renderTemplate(entry);
  const args = [
    `'${entry.code}'`,
    `'${entry.name}'`,
    `'${entry.severity}'`,
    `'${entry.category}'`,
    `'${entry.producer}'`,
    `(${params}) => \`${template}\``,
  ];
  if (entry.suggestion !== undefined) {
    args.push(`{ suggestion: ${quote(entry.suggestion)} }`);
  }
  return `def(${args.join(', ')})`;
}

function renderParam(param) {
  return `${param.name}: ${param.type}`;
}

function renderTemplate(entry) {
  return entry.message.replace(/\{([a-zA-Z][a-zA-Z0-9]*)\}/g, '${$1}');
}

function constantName(name) {
  return name.replace(/-/g, '_').toUpperCase();
}

function quote(text) {
  return `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
}

module.exports = { generateTs };
