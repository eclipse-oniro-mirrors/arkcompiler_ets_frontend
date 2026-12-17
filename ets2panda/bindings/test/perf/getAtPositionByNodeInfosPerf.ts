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

import fs from 'fs';
import path from 'path';
import { AstNodeType, Lsp, NodeInfo, TextDocumentChangeInfo } from '../../src';
import { getLsp, getRealPath } from '../utils';

const MODULE = 'getAtPositionByNodeInfosPerf';
const SMALL = 'small.ets';
const LARGE = 'large.ets';
const USE_DECL = 'use.d.ets';
const COLD_ITERS = 5;
const WARM_ITERS = 100;

interface Stats {
  count: number;
  meanMs: number;
  minMs: number;
  maxMs: number;
  p50Ms: number;
}

function computeStats(times: number[]): Stats {
  const sorted = [...times].sort((a, b) => a - b);
  const sum = times.reduce((acc, t) => acc + t, 0);
  return {
    count: times.length,
    meanMs: sum / times.length,
    minMs: sorted[0],
    maxMs: sorted[sorted.length - 1],
    p50Ms: sorted[Math.floor(sorted.length / 2)]
  };
}

function rssMB(): number {
  return process.memoryUsage().rss / (1024 * 1024);
}

function generateHelperSource(): string {
  return 'export function helper(): void {\n}\n';
}

function generateSmallSource(): string {
  return `'use static';

import { helper } from './helper';

export enum Color {
    Red = 0,
    Green = 1,
    Blue = 2
}

export class Foo {
    count: number = 0;
    bar(): void {
    }
}

export function baz(): Foo {
    helper();
    return new Foo();
}
`;
}

function generateLargeSource(): string {
  const parts: string[] = [`'use static';\n\nimport { helper } from './helper';\n\n`];
  const classCount = 150;
  for (let c = 0; c < classCount; c++) {
    parts.push(`export class Big${c} {\n`);
    parts.push(`    field${c}: number = ${c};\n`);
    for (let m = 0; m < 3; m++) {
      parts.push(`    method${m}(v${m}: number): number {\n        return v${m} + ${c};\n    }\n`);
    }
    parts.push(`}\n\n`);
  }
  parts.push(`export function useBig(v: number): number {\n    const b = new Big0();\n    helper();\n    return b.method0(v);\n}\n`);
  return parts.join('');
}

function generateUseDeclSource(): string {
  return `import { Foo } from './small';

export declare function make(): Foo;
`;
}

function writeFixtures(): void {
  const moduleDir = path.resolve('test', 'testcases', MODULE);
  fs.mkdirSync(moduleDir, { recursive: true });
  fs.writeFileSync(path.join(moduleDir, 'helper.ets'), generateHelperSource());
  fs.writeFileSync(path.join(moduleDir, SMALL), generateSmallSource());
  fs.writeFileSync(path.join(moduleDir, LARGE), generateLargeSource());
  fs.writeFileSync(path.join(moduleDir, USE_DECL), generateUseDeclSource());
}

function cleanupFixtures(): void {
  fs.rmSync(path.resolve('test', 'testcases', MODULE), { recursive: true, force: true });
  fs.rmSync(path.resolve('test', 'testcases', '.idea', '.deveco', MODULE), { recursive: true, force: true });
}

function declLikePath(fileName: string): string {
  return getRealPath(MODULE, path.join('build-tools', 'interop', 'declaration', fileName));
}

function classInfo(name: string): NodeInfo {
  return { name, kind: AstNodeType.CLASS_DECLARATION };
}

function methodInfo(name: string): NodeInfo {
  return { name, kind: AstNodeType.METHOD_DEFINITION };
}

function measure(label: string, iters: number, fn: () => unknown, validate: (result: unknown) => boolean): Stats {
  const times: number[] = [];
  let valid = true;
  for (let i = 0; i < iters; i++) {
    const start = process.hrtime.bigint();
    const result = fn();
    const end = process.hrtime.bigint();
    times.push(Number(end - start) / 1e6);
    if (!validate(result)) {
      valid = false;
    }
  }
  const stats = computeStats(times);
  const flag = valid ? '' : '  [INVALID RESULT]';
  console.log(
    `  ${label.padEnd(44)} n=${String(stats.count).padStart(4)}  ` +
      `mean=${stats.meanMs.toFixed(3)} ms  min=${stats.minMs.toFixed(3)}  ` +
      `p50=${stats.p50Ms.toFixed(3)}  max=${stats.maxMs.toFixed(3)}${flag}`
  );
  return stats;
}

function isDefinitionHit(result: unknown): boolean {
  return (
    result !== undefined && result !== null && typeof (result as { length?: number }).length === 'number' &&
    (result as { length: number }).length > 0
  );
}

function isReferenceHit(result: unknown): boolean {
  return Array.isArray(result) && result.length >= 1;
}

function warmCacheWith(lsp: Lsp, fileName: string): void {
  const content = fs.readFileSync(getRealPath(MODULE, fileName), 'utf8');
  const change: TextDocumentChangeInfo = { newDoc: content };
  lsp.modifyFilesMap(getRealPath(MODULE, fileName), change);
}

function runColdPhase(lsp: Lsp): void {
  console.log('\n[COLD] filesMap empty - each call runs createContext + native query + destroyContext');
  const coldRssBefore = rssMB();
  measure(
    `definition  chain=1 ${SMALL}`,
    COLD_ITERS,
    () => lsp.getDefinitionAtPosition(declLikePath(SMALL), 0, [classInfo('Foo')]),
    isDefinitionHit
  );
  measure(
    `definition  chain=2 ${SMALL}`,
    COLD_ITERS,
    () => lsp.getDefinitionAtPosition(declLikePath(SMALL), 0, [classInfo('Foo'), methodInfo('bar')]),
    isDefinitionHit
  );
  measure(
    `reference   chain=1 ${SMALL}`,
    COLD_ITERS,
    () => lsp.getReferencesAtPosition(declLikePath(SMALL), 0, [classInfo('Foo')]),
    isReferenceHit
  );
  measure(
    `renameLoc   chain=1 ${SMALL}`,
    COLD_ITERS,
    () => lsp.findRenameLocations(declLikePath(SMALL), 0, [classInfo('Foo')]),
    isReferenceHit
  );
  measure(
    `definition  chain=1 ${LARGE}`,
    COLD_ITERS,
    () => lsp.getDefinitionAtPosition(declLikePath(LARGE), 0, [classInfo('Big0')]),
    isDefinitionHit
  );
  console.log(
    `  RSS: ${coldRssBefore.toFixed(0)} MB -> ${rssMB().toFixed(0)} MB after cold phase`
  );
}

function runCallbackFlow(lsp: Lsp): void {
  console.log('\n[IDE CALLBACK FLOW] reference query on decl file -> nodeInfos callback -> index path');
  const useSrc = getRealPath(MODULE, USE_DECL);
  const useContent = fs.readFileSync(useSrc, 'utf8');
  const fooInUseOffset = useContent.indexOf('make(): Foo') + 'make(): '.length;
  const refsStart = Date.now();
  const refs = lsp.getReferencesAtPosition(useSrc, fooInUseOffset);
  const selfRef = refs?.find((ref) => ref.fileName.valueOf().endsWith(USE_DECL));
  const nodeInfosFromQuery = selfRef?.nodeInfos;
  console.log(
    `  reference query: ${Date.now() - refsStart} ms, refs=${refs?.length ?? 0}, nodeInfos=${
      nodeInfosFromQuery ? nodeInfosFromQuery.length : 'none'
    }`
  );
  if (nodeInfosFromQuery !== undefined && nodeInfosFromQuery.length > 0) {
    measure(
      `definition callback (index path) ${USE_DECL}`,
      WARM_ITERS,
      () => lsp.getDefinitionAtPosition(useSrc, 0, nodeInfosFromQuery),
      isDefinitionHit
    );
    measure(
      `reference callback (index path) ${USE_DECL}`,
      WARM_ITERS,
      () => lsp.getReferencesAtPosition(useSrc, 0, nodeInfosFromQuery),
      isReferenceHit
    );
  } else {
    console.log('  [SETUP FAILURE] reference carried no nodeInfos; index path not exercised');
  }
  console.log(`  RSS: ${rssMB().toFixed(0)} MB after callback flow`);
}

function runWarmSmallPhase(lsp: Lsp): void {
  console.log(`\n[WARM] context cached via modifyFilesMap(${SMALL})`);
  warmCacheWith(lsp, SMALL);
  console.log(`  RSS after warm-up: ${rssMB().toFixed(0)} MB`);
  measure(
    `definition  chain=1 ${SMALL}`,
    WARM_ITERS,
    () => lsp.getDefinitionAtPosition(declLikePath(SMALL), 0, [classInfo('Foo')]),
    isDefinitionHit
  );
  measure(
    `definition  chain=2 ${SMALL}`,
    WARM_ITERS,
    () => lsp.getDefinitionAtPosition(declLikePath(SMALL), 0, [classInfo('Foo'), methodInfo('bar')]),
    isDefinitionHit
  );
  measure(
    `reference   chain=1 ${SMALL}`,
    WARM_ITERS,
    () => lsp.getReferencesAtPosition(declLikePath(SMALL), 0, [classInfo('Foo')]),
    isReferenceHit
  );
  measure(
    `renameLoc   chain=1 ${SMALL}`,
    WARM_ITERS,
    () => lsp.findRenameLocations(declLikePath(SMALL), 0, [classInfo('Foo')]),
    isReferenceHit
  );
  const smallContent = fs.readFileSync(getRealPath(MODULE, SMALL), 'utf8');
  const fooUseOffset = smallContent.indexOf('new Foo()') + 'new '.length;
  measure(
    `baseline: plain offset query ${SMALL}`,
    WARM_ITERS,
    () => lsp.getDefinitionAtPosition(getRealPath(MODULE, SMALL), fooUseOffset),
    isDefinitionHit
  );
}

function runWarmLargePhase(lsp: Lsp): void {
  console.log(`\n[WARM] context switched via modifyFilesMap(${LARGE})`);
  warmCacheWith(lsp, LARGE);
  console.log(`  RSS after warm-up: ${rssMB().toFixed(0)} MB`);
  measure(
    `definition  chain=1 ${LARGE}`,
    WARM_ITERS,
    () => lsp.getDefinitionAtPosition(declLikePath(LARGE), 0, [classInfo('Big0')]),
    isDefinitionHit
  );
  measure(
    `definition  chain=2 ${LARGE}`,
    WARM_ITERS,
    () => lsp.getDefinitionAtPosition(declLikePath(LARGE), 0, [classInfo('Big0'), methodInfo('method0')]),
    isDefinitionHit
  );
}

function main(): void {
  writeFixtures();
  let lsp: Lsp | undefined;
  try {
    console.log(`node ${process.version}, module: ${MODULE}`);
    const constructedAt = Date.now();
    lsp = getLsp(MODULE, [], { declgenOutDir: getRealPath(MODULE, '.') });
    console.log(
      `Lsp construction: ${Date.now() - constructedAt} ms, RSS after: ${rssMB().toFixed(0)} MB`
    );

    runColdPhase(lsp);
    runCallbackFlow(lsp);
    runWarmSmallPhase(lsp);
    runWarmLargePhase(lsp);

    console.log(`\nFinal RSS: ${rssMB().toFixed(0)} MB`);
  } finally {
    lsp?.dispose();
    cleanupFixtures();
  }
}

main();
