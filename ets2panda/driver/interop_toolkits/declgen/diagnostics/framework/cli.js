#!/usr/bin/env node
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
 * Diagnostics registry framework CLI: generate / check.
 *
 *   generate — read diagnostics/diagnostics.yaml, validate, write
 *              src/diagnostics/codes.generated.ts (committed).
 *   check    — regenerate in memory and diff against the file on disk;
 *              non-zero exit when out of sync (CI gate).
 *
 * Pure JS: a build-time tool with no compile step. The only borrowed
 * dependency is js-yaml from the declgen package's node_modules.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

const root = path.join(__dirname, '..', '..');
const yamlPath = path.join(root, 'diagnostics', 'diagnostics.yaml');
const outPath = path.join(root, 'src', 'diagnostics', 'codes.generated.ts');

const { normalizeRegistry } = require('./model');
const { validate } = require('./validator');
const { generateTs } = require('./generator');
const yaml = loadYaml();

const command = process.argv[2];
switch (command) {
  case 'generate':
    runGenerate();
    break;
  case 'check':
    runCheck();
    break;
  default:
    process.stderr.write('usage: node diagnostics/framework/cli.js <generate|check>\n');
    process.exitCode = 2;
}

function runGenerate() {
  const generated = build();
  fs.writeFileSync(outPath, generated, 'utf8');
  // Format through the package's prettier so generate/check and local
  // formatting agree (otherwise prettier --write makes check fail).
  try {
    execSync(`node ${JSON.stringify(prettierBin())} --write ${JSON.stringify(outPath)}`, { stdio: 'pipe' });
  } catch (error) {
    process.stderr.write(`warning: prettier pass failed: ${error.message}\n`);
  }
  process.stdout.write(`wrote ${path.relative(root, outPath)} (${countEntries()} entries)\n`);
}

function runCheck() {
  if (!fs.existsSync(outPath)) {
    process.stderr.write(`${path.relative(root, outPath)} does not exist; run generate\n`);
    process.exitCode = 1;
    return;
  }
  const onDisk = fs.readFileSync(outPath, 'utf8');
  const expected = formatted(build());
  if (onDisk !== expected) {
    process.stderr.write(`${path.relative(root, outPath)} is out of sync with the YAML; run generate\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`in sync (${countEntries()} entries)\n`);
}

/** The expected on-disk form: generator output run through prettier. */
function formatted(text) {
  try {
    return execSync(`node ${JSON.stringify(prettierBin())} --stdin-filepath ${JSON.stringify(outPath)}`, {
      input: text,
      stdio: ['pipe', 'pipe', 'pipe'],
    }).toString('utf8');
  } catch (error) {
    // Prettier unavailable: fall back to the raw generator output.
    return text;
  }
}

function build() {
  const registry = normalizeRegistry(yaml);
  const issues = validate(registry);
  if (issues.length > 0) {
    for (const issue of issues) {
      process.stderr.write(
        `validation error${issue.entry !== undefined ? ` [${issue.entry}]` : ''}: ${issue.message}\n`,
      );
    }
    throw new Error(`${issues.length} validation error(s)`);
  }
  return generateTs(registry);
}

function countEntries() {
  return normalizeRegistry(yaml).entries.length;
}

function loadYaml() {
  const yamlModule = require(path.join(root, 'node_modules', 'js-yaml'));
  return yamlModule.load(fs.readFileSync(yamlPath, 'utf8'));
}

function prettierBin() {
  return path.join(root, 'node_modules', 'prettier', 'bin', 'prettier.cjs');
}
