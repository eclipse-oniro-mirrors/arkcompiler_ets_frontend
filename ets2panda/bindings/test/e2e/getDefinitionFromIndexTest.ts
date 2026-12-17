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
import { getLsp, getRealPath } from '../utils';
import { AstNodeType, NodeInfo } from '../../src';

describe('getDefinitionFromIndexTest', () => {
  const moduleName: string = 'getDefinitionFromIndex';
  // The module root holds the generated declaration fixtures for both callback hops.
  const lsp = getLsp(moduleName, [], { declgenOutDir: getRealPath(moduleName, '.') });
  const smallPath = getRealPath(moduleName, 'small.ets');
  const usePath = getRealPath(moduleName, 'use.d.ets');
  const midPath = getRealPath(moduleName, 'mid.d.ets');
  const declLikePath = (fileName: string): string =>
    getRealPath(moduleName, path.join('build-tools', 'interop', 'declaration', fileName));
  const smallSource = fs.readFileSync(smallPath, 'utf8');
  const useSource = fs.readFileSync(usePath, 'utf8');
  const midSource = fs.readFileSync(midPath, 'utf8');
  const fooDefinitionStart = smallSource.indexOf('class Foo') + 'class '.length;
  const fooUseStart = useSource.indexOf('make(): Foo') + 'make(): '.length;
  const barDefinitionStart = midSource.indexOf('class Bar') + 'class '.length;
  const barUseStart = useSource.indexOf('take(b: Bar)') + 'take(b: '.length;
  let extractedNodeInfos: NodeInfo[] | undefined;
  let hopNodeInfos: NodeInfo[] | undefined;

  test('ast_fallback_before_any_reference_query', () => {
    const res = lsp.getDefinitionAtPosition(declLikePath('small.ets'), 0, [
      { name: 'Foo', kind: AstNodeType.CLASS_DECLARATION }
    ]);
    expect(res ? path.basename(res.fileName.valueOf()) : undefined).toBe('small.ets');
    expect(res?.start).toBe(fooDefinitionStart);
    expect(res?.length).toBe(3);
  });

  test('reference_query_attaches_node_infos', () => {
    const res = lsp.getReferencesAtPosition(usePath, fooUseStart);
    expect(res).toBeDefined();
    const selfReference = res?.find((ref) => path.basename(ref.fileName.valueOf()) === 'use.d.ets');
    expect(selfReference).toBeDefined();
    expect(selfReference?.nodeInfos).toBeDefined();
    expect(selfReference?.nodeInfos?.length ?? 0).toBeGreaterThan(0);
    const innermost = selfReference?.nodeInfos?.[selfReference!.nodeInfos!.length - 1];
    expect(innermost?.name).toBe('Foo');
    extractedNodeInfos = selfReference?.nodeInfos;
  });

  test('definition_resolved_through_index', () => {
    expect(extractedNodeInfos).toBeDefined();
    const res = lsp.getDefinitionAtPosition(usePath, 0, extractedNodeInfos!);
    expect(res ? path.basename(res.fileName.valueOf()) : undefined).toBe('small.ets');
    expect(res?.start).toBe(fooDefinitionStart);
    expect(res?.length).toBe(3);
  });

  test('reference_anchor_resolved_through_index', () => {
    expect(extractedNodeInfos).toBeDefined();
    const res = lsp.getReferencesAtPosition(usePath, 0, extractedNodeInfos!);
    expect(res).toBeDefined();
    expect(res?.length).toBe(1);
    expect(res && res[0] ? path.basename(res[0].fileName.valueOf()) : undefined).toBe('small.ets');
    expect(res?.[0]?.start).toBe(fooDefinitionStart);
    expect(res?.[0]?.length).toBe(3);
  });

  test('definition_hop_attaches_node_infos', () => {
    const res = lsp.getDefinitionAtPosition(usePath, barUseStart);
    expect(res ? path.basename(res.fileName.valueOf()) : undefined).toBe('mid.d.ets');
    expect(res?.start).toBe(barDefinitionStart);
    expect(res?.length).toBe(3);
    expect(res?.nodeInfos).toBeDefined();
    const innermost = res?.nodeInfos?.[res!.nodeInfos!.length - 1];
    expect(innermost?.name).toBe('Bar');
    hopNodeInfos = res?.nodeInfos;
  });

  test('definition_hop_callback_through_index', () => {
    expect(hopNodeInfos).toBeDefined();
    const res = lsp.getDefinitionAtPosition(midPath, 0, hopNodeInfos!);
    expect(res ? path.basename(res.fileName.valueOf()) : undefined).toBe('mid.d.ets');
    expect(res?.start).toBe(barDefinitionStart);
    expect(res?.length).toBe(3);
  });

  test('stale_memo_symbol_id_is_rejected', () => {
    expect(extractedNodeInfos).toBeDefined();
    // The chain key carries the defining file (use.d.ets reported the reference here).
    const chainKey = `${usePath.replace(/\\/g, '/')}|` +
      extractedNodeInfos!
        .map((info) => `${info.name}:${info.kind}:${info.paramNumber ?? -1}`)
        .join('|');
    const memo = (lsp as unknown as { nodeInfoOriginMemo: Map<string, bigint> }).nodeInfoOriginMemo;
    expect(memo.get(chainKey)).toBeDefined();
    memo.set(chainKey, BigInt('0xdeadbeefdeadbeef'));
    const res = lsp.getDefinitionAtPosition(usePath, 0, extractedNodeInfos!);
    expect(res).toBeUndefined();
  });
});
