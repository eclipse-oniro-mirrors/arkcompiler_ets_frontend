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

import { WorkerPool } from '../../../../src/infrastructure/worker/workerPool';
import { GenerationSession } from '../../../../src/infrastructure/session/generationSession';

jest.mock('../../../../src/infrastructure/worker/workerPool', () => ({
  availableWorkerCount: () => 1,
  WorkerPool: jest.fn().mockImplementation(() => ({ close: jest.fn().mockResolvedValue(undefined) })),
}));

describe('worker warmup', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('creates only requested pools and reuses them within one run', async () => {
    const session = new GenerationSession();
    expect(WorkerPool).not.toHaveBeenCalled();
    expect(session.dependency()).toBe(session.dependency());
    expect(WorkerPool).toHaveBeenCalledTimes(1);
    expect(session.generation()).toBe(session.generation());
    expect(WorkerPool).toHaveBeenCalledTimes(2);
    expect(jest.mocked(WorkerPool).mock.calls.map((call) => call[2])).toEqual([
      session.diagnostics,
      session.diagnostics,
    ]);

    await session.close();
    expect(() => session.generation()).toThrow('closed');
  });

  it('does not close another run or share its diagnostic collector', async () => {
    const a = new GenerationSession();
    const b = new GenerationSession();
    const first = a.dependency();
    const second = b.dependency();
    expect(first).not.toBe(second);
    expect(a.diagnostics).not.toBe(b.diagnostics);
    await a.close();
    expect(b.dependency()).toBe(second);
    expect(jest.mocked(WorkerPool).mock.results[1].value.close).not.toHaveBeenCalled();
    await b.close();
  });
});
