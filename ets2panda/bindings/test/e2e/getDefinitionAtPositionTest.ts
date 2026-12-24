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

import { getLsp, getRealPath } from '../utils';
import fs from 'fs';
import path from 'path';

describe('getDefinitionAtPositionTest', () => {
  const moduleName: string = 'getDefinitionAtPosition';
  const lsp = getLsp(moduleName);
  test('getDefinitionAtPosition_000', () => {
    const res = lsp.getDefinitionAtPosition(getRealPath(moduleName, 'getDefinitionAtPosition2.ats'), 655);
    expect(res ? path.basename(res.fileName.valueOf()) : undefined).toBe('getDefinitionAtPosition1.ats');
    expect(res?.start).toBe(625);
    expect(res?.length).toBe(1);
  });
  test('getDefinitionAtPosition_001', () => {
    const res = lsp.getDefinitionAtPosition(getRealPath(moduleName, 'getDefinitionAtPosition3.ats'), 662);
    expect(res ? path.basename(res.fileName.valueOf()) : undefined).toBe('getDefinitionAtPosition3.ats');
    expect(res?.start).toBe(618);
    expect(res?.length).toBe(1);
  });
  test('getDefinitionAtPosition_002', () => {
    const res = lsp.getDefinitionAtPosition(getRealPath(moduleName, 'getDefinitionAtPosition5.ats'), 664);
    expect(res ? path.basename(res.fileName.valueOf()) : undefined).toBe('getDefinitionAtPosition4.ats');
    expect(res?.start).toBe(625);
    expect(res?.length).toBe(1);
  });
  test('getDefinitionAtPosition_003', () => {
    const res = lsp.getDefinitionAtPosition(getRealPath(moduleName, 'getDefinitionAtPosition7.ats'), 683);
    expect(res ? path.basename(res.fileName.valueOf()) : undefined).toBe('getDefinitionAtPosition6.ats');
    expect(res?.start).toBe(626);
    expect(res?.length).toBe(3);
  });
  test('getDefinitionAtPosition_004', () => {
    const res = lsp.getDefinitionAtPosition(getRealPath(moduleName, 'getDefinitionAtPosition9.ats'), 666);
    expect(res ? path.basename(res.fileName.valueOf()) : undefined).toBe('getDefinitionAtPosition8.ats');
    expect(res?.start).toBe(625);
    expect(res?.length).toBe(1);
  });
  test('getDefinitionAtPosition_005', () => {
    const res = lsp.getDefinitionAtPosition(getRealPath(moduleName, 'getDefinitionAtPosition11.ats'), 675);
    expect(res ? path.basename(res.fileName.valueOf()) : undefined).toBe('getDefinitionAtPosition10.ats');
    expect(res?.start).toBe(626);
    expect(res?.length).toBe(3);
  });
  test('getDefinitionAtPosition_006', () => {
    const res = lsp.getDefinitionAtPosition(getRealPath(moduleName, 'getDefinitionAtPosition13.ats'), 664);
    expect(res ? path.basename(res.fileName.valueOf()) : undefined).toBe('getDefinitionAtPosition12.ats');
    expect(res?.start).toBe(620);
    expect(res?.length).toBe(1);
  });
  test('getDefinitionAtPosition_007', () => {
    const res = lsp.getDefinitionAtPosition(getRealPath(moduleName, 'getDefinitionAtPosition15.ats'), 617);
    expect(res ? path.basename(res.fileName.valueOf()) : undefined).toBe('getDefinitionAtPosition14.ats');
    expect(res?.start).toBe(626);
    expect(res?.length).toBe(1);
  });
  test('getDefinitionAtPosition_008', () => {
    const res = lsp.getDefinitionAtPosition(getRealPath(moduleName, 'getDefinitionAtPosition17.ats'), 677);
    expect(res ? path.basename(res.fileName.valueOf()) : undefined).toBe('getDefinitionAtPosition16.ats');
    expect(res?.start).toBe(622);
    expect(res?.length).toBe(3);
  });
  test('getDefinitionAtPosition_009', () => {
    const res = lsp.getDefinitionAtPosition(getRealPath(moduleName, 'getDefinitionAtPosition19.ats'), 634);
    expect(res ? path.basename(res.fileName.valueOf()) : undefined).toBe('taskpool.ats');
    expect(res?.length).toBe(4);
  });
  test('getDefinitionAtPosition_010', () => {
    const res = lsp.getDefinitionAtPosition(getRealPath(moduleName, 'getDefinitionAtPosition2.ats'), 637);
    expect(res ? path.basename(res.fileName.valueOf()) : undefined).toBe('getDefinitionAtPosition1.ats');
    expect(res?.start).toBe(0);
    expect(res?.length).toBe(0);
  });
  test('getDefinitionAtPosition_011_uses_utf16_offsets', () => {
    const fileName = getRealPath(moduleName, 'getDefinitionAtPosition44.ats');
    const source = fs.readFileSync(fileName, 'utf8');
    const targetUse = source.lastIndexOf('target + other');
    const expectedDefinition = source.indexOf('target: number');

    expect(targetUse).not.toBe(-1);
    expect(expectedDefinition).not.toBe(-1);

    const res = lsp.getDefinitionAtPosition(fileName, targetUse);

    expect(res?.start).toBe(expectedDefinition);
    expect(res?.length).toBe('target'.length);
    expect(res ? path.basename(res.fileName.valueOf()) : undefined).toBe('getDefinitionAtPosition44.ats');
  });
  test('getDefinitionAtPosition_012_uses_matching_offsets_without_emoji', () => {
    const fileName = getRealPath(moduleName, 'getDefinitionAtPosition45.ats');
    const source = fs.readFileSync(fileName, 'utf8');
    const targetUse = source.lastIndexOf('target + other');
    const expectedDefinition = source.indexOf('target: number');

    expect(targetUse).not.toBe(-1);
    expect(expectedDefinition).not.toBe(-1);

    const res = lsp.getDefinitionAtPosition(fileName, targetUse);

    expect(res?.start).toBe(expectedDefinition);
    expect(res?.length).toBe('target'.length);
    expect(res ? path.basename(res.fileName.valueOf()) : undefined).toBe('getDefinitionAtPosition45.ats');
  });
  test('getImplementationAtPosition_013_uses_utf16_offsets', () => {
    const fileName = getRealPath(moduleName, 'getDefinitionAtPosition44.ats');
    const source = fs.readFileSync(fileName, 'utf8');
    const targetUse = source.lastIndexOf('target + other');
    const expectedDefinition = source.indexOf('target: number');

    expect(targetUse).not.toBe(-1);
    expect(expectedDefinition).not.toBe(-1);

    const res = lsp.getImplementationAtPosition(fileName, targetUse);

    expect(res?.start).toBe(expectedDefinition);
    expect(res?.length).toBe('target'.length);
    expect(res ? path.basename(res.fileName.valueOf()) : undefined).toBe('getDefinitionAtPosition44.ats');
  });
});
