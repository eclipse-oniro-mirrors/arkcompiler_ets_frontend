/*
 * Copyright (c) 2025-2026 Huawei Device Co., Ltd.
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

import fs from 'fs';
import os from 'os';
import path from 'path';
import { AstNodeType, LspCompletionInfo, LspDiagsNode } from '../../src';
import { getLsp, getLspWithUi, getMultiModuleLsp, getRealPath } from '../utils';

describe('importDynamicSdkTest', () => {
  const moduleName: string = 'importDynamicSdk';
  // SDK declarations are migrating from '.d.ets' to '.d.ats': an SDK build may ship either
  // suffix for the same module, so path assertions accept both spellings.
  const sdkDeclPathPattern = (module: string): RegExp =>
    new RegExp(`@${module.replace(/\./g, '\\.')}\\.d\\.(ets|ats)$`);
  const DIAGNOSTICS_001 = [
    {
      message: `Expected 3 arguments, got 0.`,
      range: { start: { line: 55, character: 1 }, end: { line: 55, character: 6 } }
    },
    {
      message: `No matching call signature for info()`,
      range: { start: { line: 55, character: 1 }, end: { line: 55, character: 6 } }
    }
  ];
  const DIAGNOSTICS_DYNAMIC_IMPORT = [
    {
      message: `Cannot find imported element 'hilogdynamic'`,
      range: { start: { line: 16, character: 9 }, end: { line: 16, character: 21 } }
    },
    {
      message: `Cannot find imported element 'hilog123'`,
      range: { start: { line: 17, character: 9 }, end: { line: 17, character: 17 } }
    }
  ];
  const NODE_INFOS_INTEROP_DEFINITION = [
    { name: 'hilog', kind: AstNodeType.CLASS_DECLARATION },
    { name: 'getOutputDir', kind: AstNodeType.METHOD_DEFINITION }
  ];
  const COMPLETIONS_002 = [
    {
      name: 'batterySOC: number',
      sortText: '14',
      insertText: 'batterySOC',
      kind: 10,
      data: null,
      hasAction: false
    },
    {
      name: 'chargingStatus: BatteryChargeState',
      sortText: '14',
      insertText: 'chargingStatus',
      kind: 10,
      data: null,
      hasAction: false
    },
    {
      name: 'healthStatus: BatteryHealthState',
      sortText: '14',
      insertText: 'healthStatus',
      kind: 10,
      data: null,
      hasAction: false
    },
    {
      name: 'pluggedType: BatteryPluggedType',
      sortText: '14',
      insertText: 'pluggedType',
      kind: 10,
      data: null,
      hasAction: false
    },
    {
      name: 'voltage: number',
      sortText: '14',
      insertText: 'voltage',
      kind: 10,
      data: null,
      hasAction: false
    },
    {
      name: 'technology: string',
      sortText: '14',
      insertText: 'technology',
      kind: 10,
      data: null,
      hasAction: false
    },
    {
      name: 'batteryTemperature: number',
      sortText: '14',
      insertText: 'batteryTemperature',
      kind: 10,
      data: null,
      hasAction: false
    },
    {
      name: 'isBatteryPresent: boolean',
      sortText: '14',
      insertText: 'isBatteryPresent',
      kind: 10,
      data: null,
      hasAction: false
    },
    {
      name: 'batteryCapacityLevel: BatteryCapacityLevel',
      sortText: '14',
      insertText: 'batteryCapacityLevel',
      kind: 10,
      data: null,
      hasAction: false
    },
    {
      name: 'nowCurrent: number',
      sortText: '14',
      insertText: 'nowCurrent',
      kind: 10,
      data: null,
      hasAction: false
    },
    {
      name: 'BatteryPluggedType',
      sortText: '13',
      insertText: 'BatteryPluggedType',
      kind: 13,
      data: null,
      hasAction: false
    },
    {
      name: 'BatteryChargeState',
      sortText: '13',
      insertText: 'BatteryChargeState',
      kind: 13,
      data: null,
      hasAction: false
    },
    {
      name: 'BatteryHealthState',
      sortText: '13',
      insertText: 'BatteryHealthState',
      kind: 13,
      data: null,
      hasAction: false
    },
    {
      name: 'BatteryCapacityLevel',
      sortText: '13',
      insertText: 'BatteryCapacityLevel',
      kind: 13,
      data: null,
      hasAction: false
    },
    {
      name: 'CommonEventBatteryChangedKey',
      sortText: '13',
      insertText: 'CommonEventBatteryChangedKey',
      kind: 13,
      data: null,
      hasAction: false
    }
  ];
  function toMatchCompletions(realValue: LspCompletionInfo | undefined, expect: any, sliceSize: number) {
    for (let i = 0; i < sliceSize; i++) {
      const entry = realValue?.entries[i];
      if (
        entry?.name === expect.name &&
        entry?.sortText === expect.sortText &&
        entry?.insertText === expect.insertText &&
        entry?.kind === expect.kind
      ) {
        return true;
      }
    }
    return false;
  }

  function toMatchDiagnostics(expect: any, realValue: LspDiagsNode | undefined, sliceSize: number) {
    for (let i = 0; i < sliceSize; i++) {
      const entry = realValue?.diagnostics[i];
      const rangeMatched =
        entry?.range?.start?.line === expect.range.start.line &&
        entry?.range?.start?.character === expect.range.start.character &&
        entry?.range?.end?.line === expect.range.end.line &&
        entry?.range?.end?.character === expect.range.end.character;
      if (
        entry?.message === expect.message &&
        rangeMatched
      ) {
        return true;
      }
    }
    return false;
  }

  function expectEntriesContainUnorderedWithCompletions(realValue: LspCompletionInfo | undefined, expected: any[]) {
    expect(realValue).toBeDefined();
    expected.forEach((item) => {
      const entries = realValue?.entries ?? [];
      if (toMatchCompletions(realValue, item, entries.length)) {
        return;
      }
      const expectedFields = {
        name: item.name,
        sortText: item.sortText,
        insertText: item.insertText,
        kind: item.kind
      };
      const sameNameEntries = entries.filter((entry) => entry?.name === item.name);
      if (sameNameEntries.length === 0) {
        // The expected entry is missing entirely: show every received name.
        expect(entries.map((entry) => entry?.name)).toContain(item.name);
        return;
      }
      // The name exists but some field differs: diff against the closest candidate so the
      // mismatching fields are visible.
      const matchedFieldCount = (entry: any) =>
        [
          entry?.name === item.name,
          entry?.sortText === item.sortText,
          entry?.insertText === item.insertText,
          entry?.kind === item.kind
        ].filter(Boolean).length;
      const closest = sameNameEntries.reduce((best, entry) =>
        matchedFieldCount(entry) > matchedFieldCount(best) ? entry : best);
      expect(closest).toMatchObject(expectedFields);
    });
  }

  function expectEntriesContainUnorderedWithDiagnostics(expected: any[], realValue: LspDiagsNode | undefined) {
    expect(realValue).toBeDefined();
    expected.forEach((item) => {
      const diagnostics = realValue?.diagnostics ?? [];
      if (toMatchDiagnostics(item, realValue, diagnostics.length)) {
        return;
      }
      const sameMessageDiagnostics = diagnostics.filter((diagnostic) => diagnostic?.message === item.message);
      if (sameMessageDiagnostics.length === 0) {
        // The expected diagnostic is missing entirely: show every received message.
        expect(diagnostics.map((diagnostic) => diagnostic?.message)).toContain(item.message);
        return;
      }
      // The message exists but the range differs: diff against the closest candidate so the
      // mismatching range fields are visible.
      const matchedFieldCount = (diagnostic: any) =>
        [
          diagnostic?.range?.start?.line === item.range.start.line,
          diagnostic?.range?.start?.character === item.range.start.character,
          diagnostic?.range?.end?.line === item.range.end.line,
          diagnostic?.range?.end?.character === item.range.end.character
        ].filter(Boolean).length;
      const closest = sameMessageDiagnostics.reduce((best, diagnostic) =>
        matchedFieldCount(diagnostic) > matchedFieldCount(best) ? diagnostic : best);
      expect(closest).toMatchObject({ message: item.message, range: item.range });
    });
  }

  const dynamicSdkRegression = process.env.SKIP_UI_PLUGINS ? test.skip : test;
  dynamicSdkRegression('Dynamic SDK file and symbol jumps return the correct node infos across modules', () => {
    const projectName = 'importDynamicSdkCanIUse';
    const fileName = getRealPath(projectName, 'Index.ets');
    const source = fs.readFileSync(fileName, 'utf-8');
    const interopApiPath = path.resolve(process.env.DYNAMIC_SDK_INTEROP_PATH ?? 'test/fixtures/dynamic-sdk/interop');
    const declarationFile = path.join(interopApiPath, 'api', '@internal', 'full', 'global.d.ets');
    const routerDeclarationFile = path.join(interopApiPath, 'api', '@ohos.router.d.ets');
    const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsp-can-i-use-'));
    const otherModule = path.join(cacheDir, 'other');
    const otherFile = path.join(otherModule, 'Index.ets');
    const otherSource = "'use static';\nexport const value = 1;\n";
    const originalArkTsConfig = process.env.ARKTSCONFIG;
    let lsp: ReturnType<typeof getLsp> | undefined;
    try {
      // This test needs the generated module config with the fixture's Dynamic SDK dependency.
      delete process.env.ARKTSCONFIG;
      fs.mkdirSync(otherModule);
      fs.writeFileSync(otherFile, otherSource);
      lsp = getMultiModuleLsp(
        projectName,
        [
          { name: 'entry', moduleType: 'har', srcPath: '.' },
          { name: 'other', moduleType: 'har', srcPath: otherModule }
        ],
        [],
        { interopApiPath, cacheDir, declgenOutDir: path.join(cacheDir, 'declgen') }
      );
      expect(lsp.getSemanticDiagnostics(fileName)?.diagnostics.map(({ message }) => message)).toEqual([]);
      expect(lsp.getSyntacticDiagnostics(fileName)?.diagnostics.map(({ message }) => message)).toEqual([]);

      const moduleTargets = [
        [source.indexOf('dynamic@ohos.router'), routerDeclarationFile],
        [source.indexOf('dynamic@internal/full/global'), declarationFile],
        [source.indexOf('globalSdk'), declarationFile],
        [source.indexOf('globalSdk.'), declarationFile],
        [source.indexOf('globalExports'), declarationFile],
        [source.indexOf('dynamic@internal/full/global', source.indexOf('globalExports')), declarationFile],
        [source.lastIndexOf('dynamic@internal/full/global'), declarationFile],
        [source.lastIndexOf('dynamic@ohos.router'), routerDeclarationFile]
      ] as const;
      const expectModuleDefinition = (offset: number, targetPath: string): void => {
        const moduleDefinition = lsp?.getDefinitionAtPosition(fileName, offset);
        const modulePath = moduleDefinition?.fileName.valueOf();
        expect(modulePath && fs.realpathSync(modulePath)).toBe(fs.realpathSync(targetPath));
        expect(moduleDefinition).toMatchObject({ start: 0, length: 0 });
        expect(moduleDefinition?.nodeInfos?.map(({ name, kind }) => ({ name, kind }))).toEqual([
          { name: 'ETSGLOBAL', kind: AstNodeType.CLASS_DECLARATION }
        ]);
      };
      for (const [offset, targetPath] of moduleTargets) {
        expectModuleDefinition(offset, targetPath);
      }

      const definition = lsp.getDefinitionAtPosition(fileName, source.lastIndexOf('canIUse('));
      const definitionPath = definition?.fileName.valueOf();
      expect(definitionPath && fs.realpathSync(definitionPath)).toBe(fs.realpathSync(declarationFile));
      expect(definition?.length).toBe('canIUse'.length);
      expect(definition?.nodeInfos?.map(({ name, kind, paramNumber }) => ({ name, kind, paramNumber }))).toEqual([
        { name: 'ETSGLOBAL', kind: AstNodeType.CLASS_DECLARATION },
        { name: 'canIUse', kind: AstNodeType.METHOD_DEFINITION, paramNumber: 1 }
      ]);

      // One cross-module query exercises the temporary context path.
      lsp.modifyFilesMap(otherFile, { newDoc: otherSource });
      expectModuleDefinition(source.indexOf('globalExports'), declarationFile);
    } finally {
      if (originalArkTsConfig === undefined) {
        delete process.env.ARKTSCONFIG;
      } else {
        process.env.ARKTSCONFIG = originalArkTsConfig;
      }
      lsp?.dispose();
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }
  });

  describe('No UI Plugins', () => {
    // These cases build the AST cache (initAstCache), which resolves the fixture's
    // dynamic SDK declarations. Environments whose ets/dynamic fixture cannot be
    // parsed (gate fixture builds) run with SKIP_UI_PLUGINS and skip them.
    let lsp: ReturnType<typeof getLsp> | undefined;
    const getSdkLsp = (): ReturnType<typeof getLsp> => {
      if (lsp === undefined) {
        lsp = getLsp(moduleName);
        lsp.initAstCache();
      }
      return lsp;
    };
    (process.env.SKIP_UI_PLUGINS ? test.skip : test)('importDynamicSdk_007', () => {
      const res = getSdkLsp().getCompletionAtPosition(getRealPath(moduleName, 'importDynamicSdkDynamicAutoImport.ats'), 613);
      const entries = (res?.entries ?? []).filter((entry) => entry.name === 'hilog');
      const importDeclarations = entries.map((entry) => String(entry.data?.importDeclaration ?? ''));
      // hilog is suggested once per import form: the dynamic and static canonical roots
      // plus the kit re-export of each root. The array comparison keeps the failure
      // output listing every actually received import declaration when the forms drift.
      expect([...importDeclarations].sort()).toEqual(
        ['@kit.PerformanceAnalysisKit', '@ohos.hilog', 'dynamic@kit.PerformanceAnalysisKit', 'dynamic@ohos.hilog']
      );
    });
    (process.env.SKIP_UI_PLUGINS ? test.skip : test)('importDynamicSdk_008', () => {
      const fileName = getRealPath(moduleName, 'importDynamicSdkAdditionalMessage.ats');
      const source = fs.readFileSync(path.resolve(fileName.valueOf()), 'utf-8');
      const offset = source.indexOf('hilog');
      const res = getSdkLsp().getCodeFixesAtPosition(fileName, offset, offset + 'hilog'.length, [1005]);
      expect(res).toBeDefined();
      const actions = res ?? [];
      // The import specifier keeps the module form (dynamic@ohos.hilog / @ohos.hilog) in the
      // description, while additionalMessage reports the declaration file path in both cases.
      const dynamicAction = actions.find((action) => action.description.valueOf().includes("from 'dynamic@ohos.hilog'"));
      const staticAction = actions.find(
        (action) => action.description.valueOf().includes("from '@ohos.hilog'") &&
          !action.description.valueOf().includes('dynamic@')
      );
      expect(dynamicAction).toBeDefined();
      expect(staticAction).toBeDefined();
      // The dynamic declaration comes from the dynamic SDK root
      // (<sdk>/../dynamic/build-tools/interop/<category>/@x.d.ets|@x.d.ats), not the legacy
      // static root's interop/declaration directory.
      expect(sdkDeclPathPattern('ohos.hilog').test(String(dynamicAction!.additionalMessage_))).toBe(true);
      expect(String(dynamicAction!.additionalMessage_).includes('interop')).toBe(true);
      expect(String(dynamicAction!.additionalMessage_).includes('declaration')).toBe(false);
      expect(sdkDeclPathPattern('ohos.hilog').test(String(staticAction!.additionalMessage_))).toBe(true);
      expect(String(staticAction!.additionalMessage_).includes(`${path.sep}static${path.sep}api${path.sep}`)).toBe(true);
    });

    (process.env.SKIP_UI_PLUGINS ? test.skip : test)('importDynamicSdk_009', () => {
      const fileName = getRealPath(moduleName, 'importDynamicSdkAdditionalMessage.ats');
      const source = fs.readFileSync(path.resolve(fileName.valueOf()), 'utf8');
      const offset = source.indexOf('hilog');
      const res = getSdkLsp().getCodeFixesAtPosition(fileName, offset, offset + 'hilog'.length, [1005]);
      expect(res).toBeDefined();
      // hilog is default-exported by both canonical roots (default import form) and
      // re-exported as a named export by the kit: one suggestion per import form. The
      // array comparison keeps the failure output listing every actually received
      // suggestion when the forms drift.
      const descriptions = (res ?? []).map((action) => String(action.description.valueOf())).sort();
      expect(descriptions).toEqual([
        "Add import hilog from '@ohos.hilog'",
        "Add import hilog from 'dynamic@ohos.hilog'",
        "Add import {hilog} from '@kit.PerformanceAnalysisKit'",
        "Add import {hilog} from 'dynamic@kit.PerformanceAnalysisKit'"
      ]);
    });
    (process.env.SKIP_UI_PLUGINS ? test.skip : test)('importDynamicSdk_dynamic_sdk_decl_in_rename_locations', () => {
      const fileName = getRealPath(moduleName, 'importDynamicSdkDefinitions.ats');
      const source = fs.readFileSync(path.resolve(fileName.valueOf()), 'utf8');
      const offset = source.indexOf('hilog.info') + 2;
      // The interop declaration of 'dynamic@ohos.hilog' is indexed under the importers'
      // module key (the module context externals resolve the dynamic import), so the
      // rename locations cover its declaration site; every remaining location lives in
      // a project file.
      const locs = getSdkLsp().findRenameLocations(fileName, offset);
      const interopDeclLocs = (locs ?? []).filter(
        (l) =>
          String(l.fileName).includes(`dynamic${path.sep}build-tools${path.sep}interop`) &&
          sdkDeclPathPattern('ohos.hilog').test(String(l.fileName))
      );
      expect(interopDeclLocs.length).toBe(1);
      const projectLocs = (locs ?? []).filter((l) => String(l.fileName).includes('testcases'));
      expect(projectLocs.length).toBeGreaterThan(0);
      expect((locs ?? []).length).toBe(interopDeclLocs.length + projectLocs.length);
    });
  });

  describe('With UI Plugins', () => {
    // One shared instance serves every case of the describe (the lazy singleton pattern
    // of the other e2e suites); constructing a new Lsp per case triples the suite time.
    let uiLsp: ReturnType<typeof getLspWithUi> | undefined;
    const getUiLspInstance = (): ReturnType<typeof getLspWithUi> => {
      if (uiLsp === undefined) {
        uiLsp = getLspWithUi(moduleName);
      }
      return uiLsp;
    };
    const collectFilesRecursively = (dirPath: string): string[] => {
      if (!fs.existsSync(dirPath)) {
        return [];
      }
      const entries = fs.readdirSync(dirPath, { withFileTypes: true });
      const files: string[] = [];
      entries.forEach((entry) => {
        const fullPath = path.resolve(dirPath, entry.name);
        if (entry.isDirectory()) {
          files.push(...collectFilesRecursively(fullPath));
        } else if (entry.isFile()) {
          files.push(fullPath);
        }
      });
      return files;
    };
    (process.env.SKIP_UI_PLUGINS ? test.skip : test)('importDynamicSdk_001', () => {
      const res = getUiLspInstance().getSemanticDiagnostics(getRealPath(moduleName, 'importDynamicSdkDiagnostics.ats'));
      expectEntriesContainUnorderedWithDiagnostics(DIAGNOSTICS_001, res);
    });
    (process.env.SKIP_UI_PLUGINS ? test.skip : test)('importDynamicSdk_002', () => {
      const res = getUiLspInstance().getDefinitionAtPosition(getRealPath(moduleName, 'importDynamicSdkDefinitions.ats'), 842);
      expect(sdkDeclPathPattern('ohos.batteryInfo').test(res?.fileName.valueOf() ?? '')).toBe(true);
      // The definition anchors at the 'batteryInfo' namespace declaration the query
      // resolves to, located dynamically inside the SDK declaration file: a fixed byte
      // offset would break with every SDK update that shifts the declaration text.
      const declContent = fs.readFileSync(String(res?.fileName.valueOf()), 'utf8');
      const declOffset = declContent.indexOf('declare namespace batteryInfo');
      expect(declOffset).toBeGreaterThanOrEqual(0);
      expect(res?.start).toBe(declOffset + 'declare namespace '.length);
      expect(res?.length).toBe('batteryInfo'.length);
    });
    (process.env.SKIP_UI_PLUGINS ? test.skip : test)('importDynamicSdk_003', () => {
      const res = getUiLspInstance().getDefinitionAtPosition(getRealPath(moduleName, 'importDynamicSdkDefinitions.ats'), 862);
      expect(sdkDeclPathPattern('ohos.batteryInfo').test(res?.fileName.valueOf() ?? '')).toBe(true);
      expect(res?.start).toBe(0);
      expect(res?.length).toBe(0);
    });
    (process.env.SKIP_UI_PLUGINS ? test.skip : test)('importDynamicSdk_004', () => {
      const res = getUiLspInstance().getCompletionAtPosition(getRealPath(moduleName, 'importDynamicSdkCompletions.ats'), 1521);
      expectEntriesContainUnorderedWithCompletions(res, COMPLETIONS_002);
    });
    (process.env.SKIP_UI_PLUGINS ? test.skip : test)('importDynamicSdk_005', () => {
      const res = getUiLspInstance().getSemanticDiagnostics(
        getRealPath(moduleName, 'importDynamicSdkDynamicImportDiagnostics.ats')
      );
      expectEntriesContainUnorderedWithDiagnostics(DIAGNOSTICS_DYNAMIC_IMPORT, res);
    });
    (process.env.SKIP_UI_PLUGINS ? test.skip : test)('importDynamicSdk_006', () => {
      const res = getUiLspInstance().getDefinitionAtPosition(
        getRealPath(moduleName, 'importDynamicSdkInteropDefinition.ats'),
        // The .ats fixture drops the 'use static'; line, so the query offset shifts
        // 14 bytes down from the legacy .ets value: it anchors inside 'getOutputDir'.
        663
      );
      expect(sdkDeclPathPattern('ohos.hilog').test(res?.fileName.valueOf() ?? '')).toBe(true);
      // The definition anchors at the 'getOutputDir' declaration the query resolves to,
      // located dynamically inside the SDK declaration file: a fixed byte offset would
      // break with every SDK update that shifts the declaration text.
      const declContent = fs.readFileSync(String(res?.fileName.valueOf()), 'utf8');
      const declOffset = declContent.indexOf('getOutputDir');
      expect(declOffset).toBeGreaterThanOrEqual(0);
      expect(res?.start).toBe(declOffset);
      expect(res?.length).toBe('getOutputDir'.length);
      expect(res?.nodeInfos?.map(({ name, kind }) => ({ name, kind }))).toEqual(NODE_INFOS_INTEROP_DEFINITION);
    });
  });
});
