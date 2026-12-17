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
import JSON5 from 'json5';
import { getLsp, getRealPath } from '../utils';
import { Lsp, LspDefinitionData } from '../../src';
import { global } from '../../src/common/global';
import { Es2pandaNativeModule } from '../../src/common/Es2pandaNativeModule';
import { KNativePointer, nullptr } from '../../src/common/InteropTypes';
import { passStringArray } from '../../src/common/private';
import { LspReferences } from '../../src/lsp/lspNode';
import { AstNodeType } from '../../src/common/types';
import { Es2pandaContextState } from '../../src/generated/Es2pandaEnums';

const MODULE = `kitInteropRepro_${process.pid}_${Date.now()}`;
const mode = process.env.REPRO_WITH_DEPS ?? '0';
const synthetic = mode === '1' || mode === 'main-only' || mode === 'synthetic-js';
const INTEROP_ROOT = path.resolve('test', 'ets', 'static', 'build-tools', 'interop', 'declaration');
const KIT_INTEROP = path.join(INTEROP_ROOT, 'kits', '@kit.NetworkKit.d.ets');
const HTTP_SOURCE = path.resolve('test', 'ets', 'static', 'api', '@ohos.net.http.d.ets');
const KIT_API_MODULES = [
  '@ohos.lang.interop',
  '@ohos.net.connection',
  '@ohos.net.http',
  '@ohos.net.sharing',
  '@ohos.net.webSocket',
  '@ohos.net.statistics',
  '@ohos.net.networkSecurity'
];

function writeFixtures(): void {
  const moduleDir = path.resolve('test', 'testcases', MODULE);
  fs.mkdirSync(moduleDir, { recursive: true });
  const httpImport = mode === 'external' ? "import http from '@ohos.net.http';" :
    `import { http } from '${mode === 'generated' ? 'dynamic' : ''}@kit.NetworkKit';`;
  fs.writeFileSync(
    path.join(moduleDir, 'kitUse.ets'),
    `${httpImport}

export function makeRequest(): void {
    const client = http.createHttp();
}
`
  );
}

function cleanupFixtures(): void {
  fs.rmSync(path.resolve('test', 'testcases', MODULE), { recursive: true, force: true });
  fs.rmSync(path.resolve('test', 'testcases', '.idea', '.deveco', MODULE), { recursive: true, force: true });
}

// The synthetic cases use identical paths and dependencies except for the language.
function devecoizeConfig(): void {
  const configPath = path.resolve('test', 'testcases', '.idea', '.deveco', MODULE, 'arktsconfig.json');
  const parsed = JSON5.parse(fs.readFileSync(configPath, 'utf-8'));
  const generated = parsed.compilerOptions.dependencies ?? {};
  console.log(`mode=${mode}, generated dependencies=${Object.keys(generated).length}, config=${configPath}`);
  if (mode === 'generated') {
    for (const key of ['dynamic@kit.NetworkKit', 'dynamic@ohos.net.http']) {
      if (!generated[key]?.path) {
        throw new Error(`Generated config lacks ${key}; dynamic test cannot run`);
      }
      console.log(`${key}: ${JSON.stringify(generated[key])}`);
    }
    return;
  }
  const paths = parsed.compilerOptions.paths;
  if (mode === 'external') {
    paths['@ohos.net.http'] = [HTTP_SOURCE];
    fs.writeFileSync(configPath, JSON.stringify(parsed, null, 2));
    return;
  }
  const language = mode === 'synthetic-js' ? 'js' : 'ts';
  const dependencies: Record<string, { language: string; path: string; ohmUrl: string }> = {};
  KIT_API_MODULES.forEach((moduleName) => {
    const declPath = path.join(INTEROP_ROOT, 'api', `${moduleName}.d.ets`);
    paths[moduleName] = [declPath];
    dependencies[moduleName] = { language, path: declPath, ohmUrl: moduleName };
  });
  paths['@kit.NetworkKit'] = [KIT_INTEROP];
  dependencies['@kit.NetworkKit'] = { language, path: KIT_INTEROP, ohmUrl: '@kit.NetworkKit' };
  if (synthetic) {
    parsed.compilerOptions.dependencies = dependencies;
  }
  fs.writeFileSync(configPath, JSON.stringify(parsed, null, 2));
  console.log(`synthetic dependencies=${synthetic}`);
}

// Synchronous markers survive a native crash even when stdout is piped to tee.
function traceFirstHop(lsp: Lsp): { missingProgramInError: boolean; queries: string[] } {
  const observed = { missingProgramInError: false, queries: [] as string[] };
  const helper = (lsp as unknown as { lspDriverHelper: object }).lspDriverHelper;
  function trace(target: object, names: string[]): void {
    for (const name of names) {
      const original = Reflect.get(target, name);
      if (typeof original !== 'function') {
        continue;
      }
      const wrapped = (...args: unknown[]): unknown => {
        const label = name === 'proceedToState' ? `${name}(${args[0]})` : name;
        fs.writeSync(2, `enter ${label}\n`);
        if (target === global.es2panda && name !== '_ContextProgram') {
          observed.queries.push(name);
        }
        const result = Reflect.apply(original, target, args);
        if (name === '_ContextProgram' && result === nullptr) {
          const state = global.es2pandaPublic._ContextState(args[0] as KNativePointer);
          observed.missingProgramInError = state === Es2pandaContextState.ES2PANDA_STATE_ERROR;
        }
        fs.writeSync(2, `leave ${label}\n`);
        return result;
      };
      if (!Reflect.set(target, name, wrapped)) {
        fs.writeSync(2, `cannot trace ${name}\n`);
      }
    }
  }
  trace(helper, ['createCfg', 'createCtx', 'proceedToState']);
  if (mode === 'main-only') {
    // Same synthetic config as mode 1; only the indexing scope changes in this process.
    Reflect.set(lsp, 'tryBuildSymbolReferenceIndexWithExternal',
      Reflect.get(lsp, 'tryBuildSymbolReferenceIndex'));
  }
  trace(lsp, ['getNodeInfos']);
  trace(global.es2panda, ['_ContextProgram', '_getProgramAst', '_buildSymbolReferenceIndexForContextWithExternal',
    '_buildSymbolReferenceIndexForContext', '_getDefinitionAtPosition', '_getNodeInfosByDefinitionData']);
  return observed;
}

function describeDefinition(definition: LspDefinitionData | undefined): string {
  if (!definition) {
    return 'undefined';
  }
  return `${definition.fileName.valueOf()}@${definition.start}+${definition.length}`;
}

function verifyDirectSdkSymbol(lsp: Lsp): void {
  const file = path.resolve('test', 'ets', 'static', 'api', '@ohos.net.http.d.ets');
  const source = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const ns = { name: 'http', kind: AstNodeType.CLASS_DECLARATION };
  const method = { name: 'createHttp', kind: AstNodeType.METHOD_DEFINITION, paramNumber: 0 };
  const native = global.es2panda;
  const bound = native._getBoundNodeDefinition;
  const ast = native._getDefinitionDataFromNode;
  const build = native._buildSymbolReferenceIndexForContext;
  const external = native._buildSymbolReferenceIndexForContextWithExternal;
  let hits = 0;
  let forbidden = false;
  const reject = (): never => {
    forbidden = true;
    throw new Error('Unexpected AST matching or full reference indexing during direct lookup');
  };
  try {
    native._getDefinitionDataFromNode = reject;
    native._buildSymbolReferenceIndexForContext = reject;
    native._buildSymbolReferenceIndexForContextWithExternal = reject;
    native._getBoundNodeDefinition = (...args) => {
      const ptr = bound.apply(native, args);
      if (ptr !== nullptr) { hits++; }
      return ptr;
    };
    // Each input is independent of any interop hop, previous symbol ID or file snapshot.
    for (const chain of [[ns], [ns, method]]) {
      native._removeSymbolReferenceIndexForFile(file);
      const name = chain[chain.length - 1].name;
      const pattern = chain.length === 1 ? /\bnamespace\s+(http)\s*\u007b/ : /\bfunction\s+(createHttp)\s*\(/;
      const match = pattern.exec(source);
      const start = Date.now();
      const result = lsp.getDefinitionAtPosition(file, 0, chain);
      console.log(`  direct ${name} -> ${describeDefinition(result)} (${Date.now() - start} ms)`);
      if (!match || !result || forbidden || hits !== chain.length || path.resolve(result.fileName.valueOf()) !== file ||
          result.start !== match.index + match[0].indexOf(name) || result.length !== name.length) {
        throw new Error(`Direct symbol lookup failed for ${name}: hits=${hits}, fallback=${forbidden}`);
      }
    }
    console.log('PASS: direct SDK scope lookup without AST matching or reference indexing');
  } finally {
    native._getBoundNodeDefinition = bound;
    native._getDefinitionDataFromNode = ast;
    native._buildSymbolReferenceIndexForContext = build;
    native._buildSymbolReferenceIndexForContextWithExternal = external;
    native._removeSymbolReferenceIndexForFile(file);
  }
}

// The fixture import must resolve to the original SDK declaration before the callback flows run.
function verifyExternalImportDefinition(lsp: Lsp, project: string): void {
  const offset = fs.readFileSync(project, 'utf8').indexOf('createHttp()');
  const expected = lsp.getDefinitionAtPosition(project, offset);
  console.log(`  external import -> ${describeDefinition(expected)}`);
  if (!expected || path.resolve(expected.fileName.valueOf()) !== HTTP_SOURCE) {
    throw new Error('Fixture did not import the original SDK declaration');
  }
}

// The first hop can report raw disk coordinates; node-info callbacks use normalized editor text.
function expectedCreateHttpSpan(): { offset: number; length: number; crlf: number } {
  const raw = fs.readFileSync(HTTP_SOURCE, 'utf8');
  const source = raw.replace(/\r\n/g, '\n');
  const declaration = /\bfunction\s+(createHttp)\s*\(/.exec(source);
  if (!declaration) { throw new Error('Missing createHttp declaration'); }
  return {
    offset: declaration.index + declaration[0].indexOf(declaration[1]),
    length: declaration[1].length,
    crlf: raw.length - source.length
  };
}

// The external binding resolves through the active project's Binder: no snapshot hit, no
// temporary context and no AST lookup.
function verifyActiveExternalBinding(
  lsp: Lsp, project: string, context: KNativePointer, matches: (hit: LspDefinitionData | undefined) => boolean
): void {
  const parser = lsp as unknown as { createContext: () => never; filesMap: Map<string, { fileContext: KNativePointer }> };
  const native = global.es2panda;
  const ast = native._getDefinitionDataFromNode;
  const bound = native._getBoundNodeDefinition;
  const indexed = native._getIndexedNodeDefinition;
  const create = parser.createContext;
  let hits = 0;
  let fallback = false;
  const reject = (): never => {
    fallback = true;
    throw new Error('Unexpected temporary context or AST lookup');
  };
  try {
    parser.createContext = reject;
    native._getDefinitionDataFromNode = reject;
    // Force a snapshot miss without removing the project's reference index.
    native._getIndexedNodeDefinition = () => nullptr;
    native._getBoundNodeDefinition = (...args) => {
      const ptr = bound.apply(native, args);
      if (args[0] === context && ptr !== nullptr) { hits++; }
      return ptr;
    };
    const chain = [
      { name: 'http', kind: AstNodeType.CLASS_DECLARATION },
      { name: 'createHttp', kind: AstNodeType.METHOD_DEFINITION, paramNumber: 0 }
    ];
    const start = Date.now();
    const result = lsp.getDefinitionAtPosition(HTTP_SOURCE, 0, chain);
    console.log(`  external binding -> ${describeDefinition(result)} (${Date.now() - start} ms)`);
    if (fallback || hits !== 1 || parser.filesMap.get(project)?.fileContext !== context || !matches(result)) {
      throw new Error(`External lookup failed: hits=${hits}, fallback=${fallback}`);
    }
  } finally {
    parser.createContext = create;
    native._getDefinitionDataFromNode = ast;
    native._getBoundNodeDefinition = bound;
    native._getIndexedNodeDefinition = indexed;
  }
}

// The cached query must hit the declaration snapshot without any live lookup.
function verifyCachedExternalSnapshot(
  lsp: Lsp, matches: (hit: LspDefinitionData | undefined) => boolean
): void {
  const parser = lsp as unknown as { createContext: () => never };
  const native = global.es2panda;
  const ast = native._getDefinitionDataFromNode;
  const bound = native._getBoundNodeDefinition;
  const indexed = native._getIndexedNodeDefinition;
  const create = parser.createContext;
  let fallback = false;
  const reject = (): never => {
    fallback = true;
    throw new Error('Unexpected temporary context or AST lookup');
  };
  try {
    parser.createContext = reject;
    native._getDefinitionDataFromNode = reject;
    native._getBoundNodeDefinition = reject;
    native._getIndexedNodeDefinition = indexed;
    const chain = [
      { name: 'http', kind: AstNodeType.CLASS_DECLARATION },
      { name: 'createHttp', kind: AstNodeType.METHOD_DEFINITION, paramNumber: 0 }
    ];
    const cached = lsp.getDefinitionAtPosition(HTTP_SOURCE, 0, chain);
    if (fallback || !matches(cached)) {
      throw new Error(`External snapshot position mismatch: ${describeDefinition(cached)}`);
    }
    console.log('PASS: active external binding without snapshot, temporary context or AST');
  } finally {
    parser.createContext = create;
    native._getDefinitionDataFromNode = ast;
    native._getBoundNodeDefinition = bound;
    native._getIndexedNodeDefinition = indexed;
  }
}

function verifyExternalSdkSymbol(lsp: Lsp): void {
  const project = getRealPath(MODULE, 'kitUse.ets');
  verifyExternalImportDefinition(lsp, project);
  const span = expectedCreateHttpSpan();
  console.log(`  editor offset=${span.offset}, CRLF count=${span.crlf}`);
  const matches = (hit: LspDefinitionData | undefined): boolean => !!hit &&
    path.resolve(hit.fileName.valueOf()) === HTTP_SOURCE && hit.start === span.offset &&
    hit.length === span.length;
  const parser = lsp as unknown as { filesMap: Map<string, { fileContext: KNativePointer }> };
  const context = parser.filesMap.get(project)?.fileContext;
  if (!context) { throw new Error('Missing active project context'); }
  verifyActiveExternalBinding(lsp, project, context, matches);
  verifyCachedExternalSnapshot(lsp, matches);
}

// Separate process only: successful Binder lookups populate the declaration snapshot.
function inspectKitBindings(lsp: Lsp): void {
  const native = global.es2panda;
  const collect = native._collectApiInfo;
  const { kitFiles, defaultArkTsConfig } = lsp as unknown as { kitFiles: string[]; defaultArkTsConfig: string };
  const config = JSON5.parse(fs.readFileSync(defaultArkTsConfig, 'utf8')).compilerOptions;
  const candidates = [HTTP_SOURCE, path.join(INTEROP_ROOT, 'api', path.basename(HTTP_SOURCE)),
    path.resolve('test', 'ets', 'dynamic', 'build-tools', 'interop', 'api', path.basename(HTTP_SOURCE))];
  console.log(`kit config=${defaultArkTsConfig} http paths=${JSON.stringify(config.paths?.['@ohos.net.http'])}`);
  const entries = kitFiles.filter(f => path.basename(f) === '@kit.NetworkKit.d.ets' || candidates.includes(f));
  console.log(`kit inputs=${JSON.stringify(entries)}`);
  if (!entries.length) { throw new Error('No NetworkKit or HTTP input in kitFiles'); }
  const ns = ['http', String(AstNodeType.CLASS_DECLARATION), '-1'];
  const method = [...ns, 'createHttp', String(AstNodeType.METHOD_DEFINITION), '0'];
  const source = fs.readFileSync(HTTP_SOURCE, 'utf8').replace(/\r\n/g, '\n');
  native._collectApiInfo = ctx => {
    const ok = collect.call(native, ctx);
    console.log(`collectApiInfo=${ok} state=${global.es2pandaPublic._ContextState(ctx)}`);
    if (!ok) { throw new Error('Kit API collection failed'); }
    for (const file of candidates) {
      const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
      const result = native._getBoundNodeDefinition(ctx, file, text, passStringArray(ns));
      const hit = result === nullptr ? undefined : new LspDefinitionData(result, file);
      console.log(`kit Binder ${file} -> ${describeDefinition(hit)}`);
    }
    return ok;
  };
  try {
    lsp.compileKits(entries);
  } finally {
    native._collectApiInfo = collect;
  }
  // createHttp was never queried while the Binder was alive.
  for (const fields of [ns, method]) {
    const ptr = native._getIndexedNodeDefinition(HTTP_SOURCE, source, passStringArray(fields));
    const hit = ptr === nullptr ? undefined : new LspDefinitionData(ptr, HTTP_SOURCE);
    console.log(`after kit disposal ${fields[fields.length - 3]} -> ${describeDefinition(hit)}`);
  }
}

// Run before the cold tests: removing a file index or looking up a bound declaration
// here would change the state we want to observe after initAstCache.
function verifyHttpModuleAnchors(lsp: Lsp): void {
  const kit = 'kits/@kit.NetworkKit.d.ets';
  const connection = 'api/@ohos.net.connection.d.ets';
  const cases: [string, AstNodeType, RegExp][] = [
    ['api/@ohos.net.http.d.ets', AstNodeType.TS_MODULE_DECLARATION, /\bnamespace\s+http\b/],
    [kit, AstNodeType.IMPORT_DEFAULT_SPECIFIER, /\bimport\s+http\b/],
    [kit, AstNodeType.EXPORT_SPECIFIER, /\bexport\s*\u007b[^\u007d]*?\bhttp\b/],
    ['api/@ohos.net.http.d.ets', AstNodeType.EXPORT_DEFAULT_DECLARATION, /\bnamespace\s+http\b/],
    [connection, AstNodeType.IMPORT_DEFAULT_SPECIFIER, /\bimport\s+(?:type\s+)?http\b/]
  ];
  for (const [relative, kind, pattern] of cases) {
    const file = path.resolve('test', 'ets', 'static', relative);
    const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    const match = pattern.exec(text);
    if (!match) { throw new Error(`Missing fixture for ${relative} kind=${kind}`); }
    const expected = match.index + match[0].lastIndexOf('http');
    const start = Date.now();
    const hit = lsp.getDefinitionAtPosition(path.join(INTEROP_ROOT, relative), 0, [{ name: 'http', kind }]);
    console.log(`${relative} kind=${kind} -> ${describeDefinition(hit)} (${Date.now() - start} ms)`);
    if (!hit || hit.fileName.valueOf() !== file || hit.start !== expected || hit.length !== 4) {
      throw new Error(`Expected ${file}@${expected}+4 for kind=${kind}`);
    }
  }
}

interface InitializedHttpState {
  filesMap: Map<string, { fileContext: KNativePointer }>;
  indexedDynamicDecls: Set<string>;
  createContext: (file: string, ...args: unknown[]) => unknown;
}

interface HttpVerifyContext {
  lsp: Lsp;
  state: InitializedHttpState;
  project: string;
  offset: number;
  source: string;
  scope: string;
}

// Logs one inspection stage of the project's reference index state.
function inspectProjectStage(verify: HttpVerifyContext, context: KNativePointer, stage: string): void {
  const native = global.es2panda;
  const { project, offset, source } = verify;
  const chain = [{ name: 'http', kind: AstNodeType.CLASS_DECLARATION }];
  // The project fixture is ASCII. Only resolve tokens in the known active program.
  const refs = new LspReferences(native._getReferencesAtPositionFromIndex(context, offset));
  const id = native._getSymbolIdAtPosition(context, project, offset);
  const ptr = id ? native._getDefinitionDataBySymbolId(id) : nullptr;
  const def = ptr === nullptr ? undefined : new LspDefinitionData(ptr);
  const snapshot = native._getIndexedNodeDefinition(HTTP_SOURCE, source,
    passStringArray(['http', String(chain[0].kind), '-1']));
  console.log(`${stage}: usage symbolId=${String(id)} definition=${describeDefinition(def)} ` +
    `original snapshot=${snapshot !== nullptr}`);
  for (const ref of refs.referenceInfos) { console.log(`  raw reference ${describeDefinition(ref)}`); }
}

// Installs the scope-filtered compileKits instrumentation; the returned closure restores it.
function instrumentCompileKits(lsp: Lsp, scope: string, source: string): () => void {
  const native = global.es2panda;
  const compile = lsp.compileKits;
  lsp.compileKits = files => {
    const selected = scope === 'full' ? files : files.filter(f => path.basename(f) === '@kit.NetworkKit.d.ets' ||
      (scope === 'network-http' && path.basename(f) === path.basename(HTTP_SOURCE) && f !== HTTP_SOURCE));
    console.log(`compileKits scope=${scope} total=${files.length} network=${selected.filter(f => f.includes('NetworkKit'))}`);
    if (scope !== 'project' && selected.length) {
      const rss = process.memoryUsage().rss;
      const start = Date.now();
      compile.call(lsp, selected);
      console.log(`compileKits completed inputs=${selected.length} elapsed=${Date.now() - start} ms ` +
        `rssDelta=${((process.memoryUsage().rss - rss) / 1048576).toFixed(1)} MiB`);
      const ptr = native._getIndexedNodeDefinition(HTTP_SOURCE, source,
        passStringArray(['http', String(AstNodeType.CLASS_DECLARATION), '-1']));
      console.log(`after Kit disposal, before project: original snapshot=${ptr !== nullptr}`);
      if (scope === 'network-http' && ptr === nullptr) { throw new Error('Missing Kit declaration snapshot'); }
    } else {
      console.log('compileKits skipped; project index only');
    }
    console.log('enter project initialization');
  };
  return () => { lsp.compileKits = compile; };
}

// The public references query must reuse the active project without creating contexts.
// Returns true when no references were found.
function collectHttpReferences(verify: HttpVerifyContext): boolean {
  const { lsp, state, project, offset } = verify;
  const create = state.createContext;
  const before = new Set(state.indexedDynamicDecls);
  try {
    state.createContext = function (file: string, ...args: unknown[]) {
      console.log(`  references createContext: ${file}`);
      return create.call(state, file, ...args);
    };
    const start = Date.now();
    const refs = lsp.getReferencesAtPosition(project, offset) ?? [];
    console.log(`public http references=${refs.length} (${Date.now() - start} ms)`);
    for (const ref of refs) {
      const nodes = ref.nodeInfos?.map(n => `${n.name}:${n.kind}`).join('/');
      console.log(`  reference ${describeDefinition(ref)} nodes=${nodes ?? 'none'}`);
    }
    for (const file of state.indexedDynamicDecls) {
      if (!before.has(file)) { console.log(`  added dynamic index: ${file}`); }
    }
    const active = state.filesMap.get(project)?.fileContext;
    if (!active) { throw new Error('Project context missing after references'); }
    inspectProjectStage(verify, active, 'after references');
    return refs.length === 0;
  } finally {
    state.createContext = create;
  }
}

// All original-declaration lookups must hit the declaration snapshot: no temporary context,
// no live Binder and no AST fallback.
function verifyBlockedOriginalLookups(verify: HttpVerifyContext, expected: number, missingReferences: boolean): void {
  const { lsp, state, source, scope } = verify;
  const native = global.es2panda;
  const create = state.createContext;
  const bound = native._getBoundNodeDefinition;
  const ast = native._getDefinitionDataFromNode;
  let blocked = false;
  try {
    state.createContext = (file: string) => {
      blocked = true;
      console.log(`  blocked temporary context: ${file}`);
      return undefined;
    };
    native._getDefinitionDataFromNode = () => { throw new Error('Unexpected AST fallback'); };
    native._getBoundNodeDefinition = () => { throw new Error('Unexpected live Binder fallback'); };
    const chain = [{ name: 'http', kind: AstNodeType.CLASS_DECLARATION }];
    const lookupStart = Date.now();
    const hit = lsp.getDefinitionAtPosition(HTTP_SOURCE, 0, chain);
    console.log(`original http -> ${describeDefinition(hit)} blocked=${blocked} (${Date.now() - lookupStart} ms)`);
    if (blocked || !hit || hit.fileName.valueOf() !== HTTP_SOURCE || hit.start !== expected || hit.length !== 4) {
      throw new Error(`Expected original http@${expected}+4 without temporary context`);
    }
    const decl = /\bfunction\s+(createHttp)\s*\(/.exec(source);
    const member = lsp.getDefinitionAtPosition(HTTP_SOURCE, 0, [...chain,
      { name: 'createHttp', kind: AstNodeType.METHOD_DEFINITION, paramNumber: 0 }]);
    console.log(`original createHttp -> ${describeDefinition(member)}`);
    if (blocked || !decl || !member || member.fileName.valueOf() !== HTTP_SOURCE ||
      member.start !== decl.index + decl[0].indexOf(decl[1]) || member.length !== decl[1].length) {
      throw new Error('Expected original createHttp from declaration snapshot');
    }
    if (scope === 'network-http' || scope === 'full') {
      verifyHttpModuleAnchors(lsp);
      if (blocked) { throw new Error('Module anchor requested a temporary context'); }
    }
    if (missingReferences) { throw new Error('No references for http usage'); }
    console.log('PASS: initialized http lookup without temporary context');
  } finally {
    state.createContext = create;
    native._getBoundNodeDefinition = bound;
    native._getDefinitionDataFromNode = ast;
  }
}

function verifyInitializedHttp(lsp: Lsp): void {
  const project = getRealPath(MODULE, 'kitUse.ets');
  const offset = fs.readFileSync(project, 'utf8').indexOf('http.createHttp()');
  const source = fs.readFileSync(HTTP_SOURCE, 'utf8').replace(/\r\n/g, '\n');
  const match = /\bnamespace\s+(http)\s*\u007b/.exec(source);
  if (!match || offset < 0) { throw new Error('Missing HTTP namespace or usage'); }
  const expected = match.index + match[0].indexOf('http');
  const state = lsp as unknown as InitializedHttpState;
  const scope = process.env.REPRO_KIT_SCOPE ?? 'network';
  const restoreCompileKits = instrumentCompileKits(lsp, scope, source);
  try {
    console.log('=== initAstCache ===');
    lsp.initAstCache();
    console.log('project initialization completed');
  } finally {
    restoreCompileKits();
  }
  const context = state.filesMap.get(project)?.fileContext;
  if (!context) { throw new Error(`Unexpected active files: ${Array.from(state.filesMap.keys())}`); }
  const verify: HttpVerifyContext = { lsp, state, project, offset, source, scope };
  inspectProjectStage(verify, context, 'after init');
  const missingReferences = process.env.REPRO_INIT_AST_CACHE !== 'direct' ?
    collectHttpReferences(verify) : false;
  verifyBlockedOriginalLookups(verify, expected, missingReferences);
}

function logNativeEntryPoints(): void {
  for (const name of ['_getSymbolIdAtPosition', '_getDefinitionDataBySymbolId', '_getIndexedNodeDefinition',
    '_getBoundNodeDefinition'] as const) {
    const fn = global.es2panda[name];
    console.log(`${name} native=${typeof fn === 'function' && fn !== Es2pandaNativeModule.prototype[name]}`);
  }
}

// Step 1: definition query on the kit import usage (models DevEco go-to-def).
function queryKitImportDefinition(lsp: Lsp): LspDefinitionData | undefined {
  const kitUse = getRealPath(MODULE, 'kitUse.ets');
  const kitUseSource = fs.readFileSync(kitUse, 'utf8');
  const httpUseOffset = kitUseSource.indexOf('createHttp()');
  console.log('\n=== step 1: definition query on kit import usage (models DevEco go-to-def) ===');
  const definition = lsp.getDefinitionAtPosition(kitUse, httpUseOffset);
  console.log(`  definition lands in: ${describeDefinition(definition)}`);
  console.log(
    `  nodeInfos: ${
      definition?.nodeInfos ? definition.nodeInfos.map((n) => `${n.name}:${n.kind}`).join(',') : 'none'
    }`
  );
  return definition;
}

// Step 2: the mapped SDK callback through step 1's nodeInfos.
function runMappedSdkCallback(
  lsp: Lsp, fileName: string, nodeInfos: NonNullable<LspDefinitionData['nodeInfos']>
): LspDefinitionData | undefined {
  console.log('\n=== step 2: mapped SDK callback ===');
  const start = Date.now();
  const callback = lsp.getDefinitionAtPosition(fileName, 0, nodeInfos);
  console.log(`  callback -> ${describeDefinition(callback)} (${Date.now() - start} ms)`);
  return callback;
}

// The cross-symbol chain must hit the native index without any context or AST.
function verifyCrossSymbolNativeIndex(
  lsp: Lsp, bogusPath: string, nodeInfos: NonNullable<LspDefinitionData['nodeInfos']>,
  native: typeof global.es2panda, lookup: typeof global.es2panda._getIndexedNodeDefinition,
  spy: { astFallback: boolean }
): void {
  const name = 'createHttpResponseCache';
  const chain = nodeInfos.map((info, i, all) => i === all.length - 1 ?
    { name, kind: info.kind, paramNumber: 1 } : info);
  let hits = 0;
  native._getIndexedNodeDefinition = (...args) => {
    const ptr = lookup.apply(native, args);
    if (ptr !== nullptr) { hits++; }
    return ptr;
  };
  const before = Date.now();
  const other = lsp.getDefinitionAtPosition(bogusPath, 0, chain);
  console.log(`  ${name} -> ${describeDefinition(other)} (${Date.now() - before} ms)`);
  const file = path.resolve('test', 'ets', 'static', 'api', '@ohos.net.http.d.ets');
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const decl = /\bfunction\s+(createHttpResponseCache)\s*\(/.exec(text);
  if (hits !== 1 || spy.astFallback || !decl || !other || path.resolve(other.fileName.valueOf()) !== file ||
      other.start !== decl.index + decl[0].indexOf(name) || other.length !== name.length) {
    throw new Error(`Expected a native hit for ${name} in the original declaration, hits=${hits}`);
  }
  console.log('PASS: cross-symbol native index without context or AST');
}

// Step 3: the same callback through a deliberately different declFilePath form, so the
// cached path is re-entered warm.
function runBogusPathCallback(
  lsp: Lsp, definition: LspDefinitionData
): { result: LspDefinitionData | undefined; astFallback: boolean } {
  console.log('\n=== step 3: same callback with a deliberately different declFilePath form ===');
  const bogusPath = definition.fileName.valueOf().replace(/test\/ets/, 'test/ets/.');
  const start2 = Date.now();
  const parser = lsp as unknown as { createContext: () => never };
  const original = parser.createContext;
  const native = global.es2panda;
  const ast = native._getDefinitionDataFromNode;
  const lookup = native._getIndexedNodeDefinition;
  const supported = typeof lookup === 'function' && lookup !== Es2pandaNativeModule.prototype._getIndexedNodeDefinition;
  const spy = { astFallback: false };
  const rejectFallback = (): never => {
    spy.astFallback = true;
    throw new Error('Unexpected AST fallback during warm SDK callback');
  };
  let callback2: LspDefinitionData | undefined;
  try {
    parser.createContext = rejectFallback;
    native._getDefinitionDataFromNode = rejectFallback;
    callback2 = lsp.getDefinitionAtPosition(bogusPath, 0, definition.nodeInfos!);
    console.log(`  callback -> ${describeDefinition(callback2)} (${Date.now() - start2} ms)`);
    if (supported) {
      verifyCrossSymbolNativeIndex(lsp, bogusPath, definition.nodeInfos!, native, lookup, spy);
    }
  } finally {
    parser.createContext = original;
    native._getDefinitionDataFromNode = ast;
    if (supported) { native._getIndexedNodeDefinition = lookup; }
  }
  console.log(`  warm AST fallback: ${spy.astFallback}`);
  return { result: callback2, astFallback: spy.astFallback };
}

// Both callbacks must land on the original static createHttp declaration.
function verifyOriginalCreateHttpPositions(
  callback: LspDefinitionData | undefined, callback2: LspDefinitionData | undefined, astFallback: boolean
): void {
  const expected = path.resolve('test', 'ets', 'static', 'api', '@ohos.net.http.d.ets');
  const source = fs.readFileSync(expected, 'utf8').replace(/\r\n/g, '\n');
  const match = /\bfunction\s+(createHttp)\s*\(/.exec(source);
  if (!match) {
    throw new Error(`createHttp declaration missing in ${expected}`);
  }
  const name = match[1];
  const offset = match.index + match[0].indexOf(name);
  console.log(`  expected: ${expected}@${offset}+${name.length}`);
  const isExpected = (hit: LspDefinitionData | undefined, start: number): boolean =>
    hit !== undefined && path.resolve(hit.fileName.valueOf()) === expected &&
    hit.start === start && hit.length === name.length;
  if (astFallback || !isExpected(callback, offset) || !isExpected(callback2, offset)) {
    throw new Error('Expected original static createHttp declaration and no warm AST fallback');
  }
}

// Runs the scenario selected through the environment; returns true when it fully handled
// the run and main should stop.
function runEnvSelectedScenario(lsp: Lsp): boolean {
  if (process.env.REPRO_INIT_AST_CACHE === 'kits') {
    inspectKitBindings(lsp);
    return true;
  }
  if (process.env.REPRO_INIT_AST_CACHE === '1' || process.env.REPRO_INIT_AST_CACHE === 'direct') {
    verifyInitializedHttp(lsp);
    return true;
  }
  if (mode === 'external') {
    verifyExternalSdkSymbol(lsp);
    return true;
  }
  return false;
}

function main(): void {
  writeFixtures();
  let lsp: Lsp | undefined;
  try {
    lsp = getLsp(MODULE);
    console.log(`bindings=${process.env.BINDINGS_PATH}, libs=${process.env.PANDA_LIB_PATH}`);
    logNativeEntryPoints();
    devecoizeConfig();
    if (runEnvSelectedScenario(lsp)) {
      return;
    }
    if ((mode === '0' || mode === 'generated') && typeof global.es2panda._getBoundNodeDefinition === 'function' &&
        global.es2panda._getBoundNodeDefinition !== Es2pandaNativeModule.prototype._getBoundNodeDefinition) {
      verifyDirectSdkSymbol(lsp);
    }
    const observed = mode === '0' ? undefined : traceFirstHop(lsp);

    const definition = queryKitImportDefinition(lsp);

    if (mode === '1' || mode === 'main-only') {
      if (!observed?.missingProgramInError || observed.queries.length !== 0 || definition !== undefined) {
        throw new Error(`Expected ERROR with no program, no native queries and no definition: ${JSON.stringify(observed)}`);
      }
      console.log('PASS: rejected synthetic TS dependencies before AST, indexing and definition lookup');
      return;
    }

    if (definition?.nodeInfos && definition.nodeInfos.length > 0) {
      const callback = runMappedSdkCallback(lsp, definition.fileName.valueOf(), definition.nodeInfos);
      const bogus = runBogusPathCallback(lsp, definition);
      verifyOriginalCreateHttpPositions(callback, bogus.result, bogus.astFallback);
    } else {
      throw new Error('First hop returned no nodeInfos; callback not exercised');
    }
  } finally {
    lsp?.dispose();
    cleanupFixtures();
  }
}


main();
