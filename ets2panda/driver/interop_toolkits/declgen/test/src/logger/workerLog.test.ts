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

import { logger, forwardWorkerLog } from '../../../src/logger';
import { isWorkerLogMessage, WORKER_MESSAGE_KIND } from '../../../src/shared/worker/protocol';

const postMessage = jest.fn();
let mainThread = true;

jest.mock('node:worker_threads', () => ({
  get isMainThread() {
    return mainThread;
  },
  parentPort: { postMessage: (...args: unknown[]) => postMessage(...args) },
}));

jest.mock('../../../src/logger/backends/log4js', () => ({
  createLog4jsBackend: () => ({
    info: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  }),
}));

describe('worker logger IPC', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mainThread = false;
  });

  it('keeps the logger API and forwards worker events to the main backend', () => {
    logger('test.worker').debug('message');

    expect(postMessage).toHaveBeenCalledWith({
      kind: WORKER_MESSAGE_KIND.log,
      level: 'debug',
      category: 'test.worker',
      message: 'message',
    });
    const event = postMessage.mock.calls[0][0];
    expect(isWorkerLogMessage(event)).toBe(true);
    expect(forwardWorkerLog(event)).toBe(true);
    expect(forwardWorkerLog({ kind: WORKER_MESSAGE_KIND.taskResult })).toBe(false);
  });
});
