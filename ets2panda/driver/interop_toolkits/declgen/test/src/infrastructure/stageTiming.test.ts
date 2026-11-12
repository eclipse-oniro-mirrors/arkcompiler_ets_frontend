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

import { measureStage } from '../../../src/infrastructure/stageTiming';
import { logger } from '../../../src/logger';

jest.mock('../../../src/logger', () => ({ logger: jest.fn() }));

describe('measureStage', () => {
  const debug = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    (logger as jest.Mock).mockReturnValue({ debug });
  });

  it('logs synchronous completion and asynchronous failures', async () => {
    expect(measureStage('sync', () => 1)).toBe(1);
    await expect(
      measureStage('async', async () => {
        throw new Error('failed');
      }),
    ).rejects.toThrow('failed');

    expect(debug).toHaveBeenCalledWith('started');
    expect(debug).toHaveBeenCalledWith(expect.stringMatching(/^finished in \d+\.\d{2}ms$/));
    expect(debug).toHaveBeenCalledWith(expect.stringMatching(/^failed in \d+\.\d{2}ms$/));
  });
});
