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

/*
 * Unit tests for the CLI's engine adapter (src/cli/diagnostics.ts): the
 * report() bridge — fromError → engine → drain → CliEmitter → exit code.
 *
 * The rendering lane (emitters/cli.ts) writes to process.stderr directly;
 * the tests capture that stream. Exit semantics under test: a bridged error
 * never exits 0; the code follows the native severity and domain
 * (source-domain error → 1, everything else → 3), while the severity policy
 * governs rendering only.
 */

import * as common from '@interop-toolkits/common';

import { RunDiagnostics } from '../../../../src/entrypoints/cli/diagnostics';
import { ExitCode } from '../../../../src/entrypoints/cli/errors';
import { WorkerTaskFailure } from '../../../../src/diagnostics/errors';
import { ModelFindingsError } from '../../../../src/abilities/project/discovery/errors';
import type { Diagnostic } from '../../../../src/diagnostics';

describe('RunDiagnostics (the report() bridge)', () => {
  let stderrWriteSpy: jest.SpyInstance;

  beforeEach(() => {
    stderrWriteSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    process.env.NO_COLOR = '1';
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.NO_COLOR;
  });

  function rendered(): string {
    return stderrWriteSpy.mock.calls.map((call) => String(call[0])).join('');
  }

  test('an unmapped UserError is a tool defect: exit 3, rendered as unmapped', () => {
    const sink = new RunDiagnostics();
    const code = sink.reportAsDiagnostics(new common.errors.UserError({ description: 'bad input somewhere' }));
    expect(code).toBe(ExitCode.CONFIG);
    expect(rendered()).toContain('error [12000002]');
    expect(rendered()).toContain('bad input somewhere');
    expect(rendered()).not.toContain('(name:');
  });

  test('an InteropConfigError maps onto invalid-interop-config: exit 3', () => {
    const sink = new RunDiagnostics();
    const code = sink.reportAsDiagnostics(
      new common.interopConfig.InteropConfigError({ description: 'sentinel path is not set' }),
    );
    expect(code).toBe(ExitCode.CONFIG);
    expect(rendered()).toContain('error [12003001]');
    expect(rendered()).not.toContain('(name:');
  });

  test('an InternalError is a tool failure: exit 3, declgen-internal-error', () => {
    const sink = new RunDiagnostics();
    const code = sink.reportAsDiagnostics(new common.errors.InternalError('worker exploded'));
    expect(code).toBe(ExitCode.CONFIG);
    expect(rendered()).toContain('error [12000001]');
    expect(rendered()).toContain('worker exploded');
  });

  test('an unexpected throw bridges as unexpected-error: exit 3', () => {
    const sink = new RunDiagnostics();
    const code = sink.reportAsDiagnostics(new Error('ENOENT: no such file'));
    expect(code).toBe(ExitCode.CONFIG);
    expect(rendered()).toContain('error [12000003]');
    expect(rendered()).toContain('ENOENT: no such file');
    expect(rendered()).not.toContain('(name:');
  });

  test('a WorkerTaskFailure with a source-domain payload exits 1', () => {
    const sink = new RunDiagnostics();
    const failure = new WorkerTaskFailure([
      {
        code: '12005009',
        name: 'static-source-generation-failed',
        severity: 'error',
        category: 'static-generation',
        producer: 'static:worker',
        message: 'the .ets input could not be lowered',
      },
    ]);
    const code = sink.reportAsDiagnostics(failure);
    expect(code).toBe(ExitCode.SOURCE);
    expect(rendered()).toContain('error [12005009]');
    expect(rendered()).toContain('the .ets input could not be lowered');
  });

  test('a WorkerTaskFailure passes its payloads through unchanged', () => {
    const sink = new RunDiagnostics();
    const payloads: readonly Diagnostic[] = [
      {
        code: '12005001',
        name: 'unsupported-interop-scenario',
        severity: 'error',
        category: 'unsupported-interop-scenario',
        producer: 'dynamic:worker',
        message: 'the closure is not supported',
      },
      {
        code: '12005002',
        name: 'unsafe-interop-transform',
        severity: 'warning',
        category: 'unsafe-transform',
        producer: 'dynamic:worker',
        message: 'the cast is unsafe',
      },
    ];
    const code = sink.reportAsDiagnostics(new WorkerTaskFailure(payloads));
    // The source-domain error decides the exit code; the warning rides along.
    expect(code).toBe(ExitCode.SOURCE);
    expect(rendered()).toContain('error [12005001]');
    expect(rendered()).toContain('warning [12005002]');
  });

  test('a warnings-only WorkerTaskFailure still never exits 0', () => {
    const sink = new RunDiagnostics();
    const failure = new WorkerTaskFailure([
      {
        code: '12005002',
        name: 'unsafe-interop-transform',
        severity: 'warning',
        category: 'unsafe-transform',
        producer: 'dynamic:worker',
        message: 'the cast is unsafe',
      },
    ]);
    // No native error in the batch, yet the task DID fail: a thrown error
    // cannot exit 0, so the run reports a tool failure.
    expect(sink.reportAsDiagnostics(failure)).toBe(ExitCode.CONFIG);
  });

  test('an AggregateUserError flattens into one diagnostic per inner error', () => {
    const sink = new RunDiagnostics();
    const aggregate = new common.errors.AggregateUserError([
      new common.errors.UserError({ description: 'first problem' }),
      new common.errors.UserError({ description: 'second problem' }),
    ]);
    expect(sink.reportAsDiagnostics(aggregate)).toBe(ExitCode.CONFIG);
    expect(rendered()).toContain('first problem');
    expect(rendered()).toContain('second problem');
  });

  test('model findings bridge under the invalid-project-model identity', () => {
    const sink = new RunDiagnostics();
    const failure = new ModelFindingsError([
      { message: "Module 'entry' declares no package name", filePath: '/proj/entry/oh-package.json5' },
      { message: "Duplicate package name 'com.example.entry'", filePath: '/proj/lib/oh-package.json5' },
    ]);
    expect(sink.reportAsDiagnostics(failure)).toBe(ExitCode.CONFIG);
    const text = rendered();
    expect(text).toContain('error [12003002]:');
    expect(text).toContain("Module 'entry' declares no package name");
    expect(text).toContain('. At /proj/entry/oh-package.json5');
    expect(text).toContain("Duplicate package name 'com.example.entry'");
    expect(text).toContain('. At /proj/lib/oh-package.json5');
    expect(text).not.toContain('(name:');
    expect(text).toContain('hint: Fix the reported project file, then re-run.');
  });

  test('a location the message already quotes is not appended again', () => {
    const sink = new RunDiagnostics();
    const appJson = '/proj/AppScope/app.json5';
    const failure = new ModelFindingsError([
      // The manifest loaders embed the path in their messages (readJson5File).
      {
        message: `Cannot find '${appJson}': expected the AppScope/app.json5 of a DevEco Studio project in the project root.`,
        filePath: appJson,
      },
      { message: `Cannot parse '${appJson}' as JSON5: bad token`, filePath: appJson },
    ]);
    expect(sink.reportAsDiagnostics(failure)).toBe(ExitCode.CONFIG);
    const text = rendered();
    expect(text).toContain(`Cannot find '${appJson}'`);
    expect(text).toContain(`Cannot parse '${appJson}' as JSON5`);
    // The same file must not appear twice on one line.
    expect(text).not.toContain(`At ${appJson}`);
  });

  test('a location the message does not carry still renders', () => {
    const sink = new RunDiagnostics();
    const failure = new ModelFindingsError([
      // The message names the module, not the manifest; the At clause points
      // at the concrete file.
      { message: "Module 'entry' declares no package name", filePath: '/proj/entry/oh-package.json5' },
    ]);
    expect(sink.reportAsDiagnostics(failure)).toBe(ExitCode.CONFIG);
    expect(rendered()).toContain("Module 'entry' declares no package name. At /proj/entry/oh-package.json5");
  });

  test('registered rules demote rendering but never change the exit code', () => {
    const sink = new RunDiagnostics();
    sink.registerRules(['info=unmapped-user-error']);
    const code = sink.reportAsDiagnostics(new common.errors.UserError({ description: 'still failing' }));
    expect(code).toBe(ExitCode.CONFIG);
    expect(rendered()).toContain('info [12000002]');
    expect(rendered()).toContain('(was error)');
    expect(rendered()).not.toContain('error [12000002]');
  });

  test('registered rules suppress rendering but never change the exit code', () => {
    const sink = new RunDiagnostics();
    sink.registerRules(['suppress=internal']);
    const code = sink.reportAsDiagnostics(new common.errors.InternalError('silent but failing'));
    expect(code).toBe(ExitCode.CONFIG);
    expect(rendered()).toBe('');
  });

  test('without registered rules the identity policy renders natively', () => {
    const sink = new RunDiagnostics();
    expect(sink.reportAsDiagnostics(new common.errors.InternalError('plain'))).toBe(ExitCode.CONFIG);
    expect(rendered()).toContain('error [12000001]:');
    expect(rendered()).not.toContain('(was');
  });
});
