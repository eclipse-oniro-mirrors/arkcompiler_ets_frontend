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

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

describe('dependency closure worker integration', () => {
  it('resolves large dynamic inputs in parallel workers', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'declgen-worker-it-'));
    try {
      const projectRoot = path.join(root, 'project');
      const source = path.join(projectRoot, 'src', 'main.ts');
      const tsconfig = path.join(root, 'tsconfig.json');
      const arktsconfig = path.join(root, 'arktsconfig.json');
      fs.mkdirSync(path.dirname(source), { recursive: true });
      fs.writeFileSync(source, 'export const value: number = 1;\n', 'utf8');
      fs.writeFileSync(tsconfig, '{"compilerOptions":{"target":"es2021"}}', 'utf8');
      fs.writeFileSync(arktsconfig, '{"compilerOptions":{"dependencies":{}}}', 'utf8');
      const script = `
const { resolveDependencyClosures, shouldParallelize } = require(${JSON.stringify(path.resolve('lib/abilities/dependency-analysis'))});
const { createCacheLayout } = require(${JSON.stringify(path.resolve('lib/abilities/cache-management'))});
const { GenerationSession } = require(${JSON.stringify(path.resolve('lib/infrastructure/session/generationSession'))});
const session = new GenerationSession();
const source = ${JSON.stringify(source)};
const plan = { projectMetadata: { projectRoot: ${JSON.stringify(projectRoot)}, modules: { all: [] }, sources: new Map() }, sdk: { layout: { apis: { static: [], dynamic: [] }, interopApis: { static: [], dynamic: [] }, buildTools: { static: '/sdk' } } } };
const tasks = ['default', 'vip'].map(targetName => ({ targetName, targetLayout: createCacheLayout(${JSON.stringify(path.join(root, 'cache'))}).target(targetName), entries: { staticFiles: [], dynamicFiles: Array.from({ length: 64 }, () => source) }, configs: { tsconfigPath: ${JSON.stringify(tsconfig)}, arktsconfigPath: ${JSON.stringify(arktsconfig)} } }));
resolveDependencyClosures(plan, tasks, session).then(result => console.log(JSON.stringify({ parallel: shouldParallelize(tasks), result: Object.fromEntries(result) }))).catch(error => { console.error(error); process.exitCode = 1; }).finally(() => session.close());
`;
      const result = spawnSync(process.execPath, ['-e', script], {
        cwd: path.resolve('.'),
        encoding: 'utf8',
        timeout: 20_000,
      });
      if (result.status !== 0) {
        console.error(result.stderr, result.stdout);
      }
      expect(result.stderr).toBe('');
      expect(result.status).toBe(0);
      const output = JSON.parse(result.stdout) as { parallel: boolean; result: Record<string, string[]> };
      expect(output.parallel).toBe(true);
      expect(output.result).toEqual({ default: [source], vip: [source] });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
