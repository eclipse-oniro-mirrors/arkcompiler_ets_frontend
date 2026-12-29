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

import { DiagnosticEngine } from '../../../src/diagnostics';
import { WORKER_MESSAGE_KIND } from '../../../src/shared/worker/protocol';
import { RunDiagnostics } from '../../../src/entrypoints/cli/diagnostics';
import { ExitCode } from '../../../src/entrypoints/cli/errors';

const postMessage = jest.fn();
let mainThread = true;

jest.mock('node:worker_threads', () => ({
  get isMainThread() {
    return mainThread;
  },
  parentPort: { postMessage: (...args: unknown[]) => postMessage(...args) },
}));

const warning = {
  code: '12006001',
  name: 'worker-task-timeout',
  severity: 'warning' as const,
  category: 'worker',
  producer: 'static:worker',
  message: 'worker diagnostic',
};

describe('diagnostic engine IPC', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mainThread = false;
  });

  it('keeps the engine API and mirrors checkpoint rollback over IPC', () => {
    const engine = new DiagnosticEngine();
    engine.report(warning);
    const checkpoint = engine.checkpoint();
    engine.report({ ...warning, message: 'speculative' });
    engine.rollback(checkpoint);

    expect(postMessage).toHaveBeenCalledTimes(3);
    expect(postMessage.mock.calls[0][0]).toMatchObject({
      kind: WORKER_MESSAGE_KIND.diagnostic,
      operation: 'report',
      diagnostic: warning,
    });
    expect(postMessage.mock.calls[2][0]).toMatchObject({
      kind: WORKER_MESSAGE_KIND.diagnostic,
      operation: 'rollback',
      checkpoint,
    });
    expect(engine.drain()).toHaveLength(1);
  });

  it('does not forward main-thread diagnostics', () => {
    mainThread = true;
    const engine = new DiagnosticEngine();
    engine.report(warning);
    expect(postMessage).not.toHaveBeenCalled();
    expect(engine.drain()).toHaveLength(1);
  });

  it('uses the main-thread policy and diagnostics to determine the run outcome', () => {
    const sink = new RunDiagnostics();
    sink.registerRules(['suppress=worker-task-timeout']);
    sink.engine.report(warning);
    expect(sink.finish()).toBe(ExitCode.SUCCESS);
  });
});
