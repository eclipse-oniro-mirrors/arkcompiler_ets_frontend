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

import type { spinner } from '@interop-toolkits/common';

import { withProgress } from '../../../../../src/entrypoints/cli/commands/withProgress';
import { createCommandProgress } from '../../../../../src/entrypoints/cli/presenters/progress';
import type { GlobalFlags, RunContext } from '../../../../../src/entrypoints/cli/context';
import { DiagnosticEngine, SeverityPolicy } from '../../../../../src/diagnostics';

const REAL_RUN: GlobalFlags = { verbose: 0, quiet: false, dryRun: false };
const CONTEXT: RunContext = { cwd: '/project' };
const PROJECT_ROOT = '/project';

function ttyStream(): spinner.WritableStreamLike {
  return { isTTY: true, write: jest.fn() };
}

describe('withProgress', () => {
  it('starts before the handler and reports success after its asynchronous result', async () => {
    const events: string[] = [];
    const progress = {
      start: jest.fn((text: string) => events.push(`start:${text}`)),
      succeed: jest.fn(() => events.push('succeed')),
      fail: jest.fn(),
    };
    const handler = jest.fn(async (_options: { readonly name: string; readonly projectDir?: string }) => {
      events.push('work');
      return 7;
    });
    const command = withProgress<{ readonly name: string; readonly projectDir?: string }, number>(
      handler,
      (options) => `Generating ${options.name}`,
      () => progress,
    );

    await expect(command({ name: 'entry' }, CONTEXT, REAL_RUN, PROJECT_ROOT)).resolves.toBe(7);
    expect(events).toEqual(['start:Generating entry', 'work', 'succeed']);
    expect(progress.succeed).toHaveBeenCalledTimes(1);
  });

  it('reports failure before propagating the original asynchronous failure', async () => {
    const failure = new Error('generation failed');
    const progress = { start: jest.fn(), succeed: jest.fn(), fail: jest.fn() };
    const command = withProgress(
      async () => {
        throw failure;
      },
      'Generating declarations',
      () => progress,
    );

    await expect(command({}, CONTEXT, REAL_RUN, PROJECT_ROOT)).rejects.toBe(failure);
    expect(progress.start).toHaveBeenCalledWith('Generating declarations');
    expect(progress.fail).toHaveBeenCalledTimes(1);
    expect(progress.succeed).not.toHaveBeenCalled();
  });

  it.each([
    { caseName: 'an error diagnostic', severity: 'error' as const, rules: [] },
    {
      caseName: 'a warning promoted to error',
      severity: 'warning' as const,
      rules: [{ level: 'error' as const, spec: 'warnings' }],
    },
  ])('reports failure when a fulfilled handler leaves $caseName', async ({ severity, rules }) => {
    const diagnostics = new DiagnosticEngine(SeverityPolicy.fromRules(rules));
    const progress = { start: jest.fn(), succeed: jest.fn(), fail: jest.fn() };
    const command = withProgress(
      async () => {
        diagnostics.report({
          code: '12005002',
          name: 'interop-tag-unknown-subcommand',
          severity,
          category: 'interop-tags',
          producer: 'dynamic:interop-tags',
          message: 'invalid source',
        });
      },
      'Generating declarations',
      () => progress,
    );

    await command({}, { ...CONTEXT, diagnostics }, REAL_RUN, PROJECT_ROOT);

    expect(progress.fail).toHaveBeenCalledTimes(1);
    expect(progress.succeed).not.toHaveBeenCalled();
  });

  it('does not construct a spinner or resolve its label for any dry-run', async () => {
    const createProgress = jest.fn();
    const label = jest.fn(() => 'Updating configuration');
    const handler = jest.fn(() => 9);
    const command = withProgress(handler, label, createProgress);

    await expect(command({}, CONTEXT, { ...REAL_RUN, dryRun: true }, PROJECT_ROOT)).resolves.toBe(9);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(createProgress).not.toHaveBeenCalled();
    expect(label).not.toHaveBeenCalled();
  });
});

describe('createCommandProgress', () => {
  it('uses stderr with stream redirection and persists the successful elapsed time', () => {
    const animation = { start: jest.fn(), stop: jest.fn(), succeed: jest.fn(), fail: jest.fn() };
    const factory = jest.fn((_options: spinner.SpinnerOptions) => animation);
    const stream = ttyStream();
    let time = 1000;
    const progress = createCommandProgress(REAL_RUN, stream, factory, () => time);

    progress.start('Generating declarations');
    time += 1234;
    progress.succeed();

    expect(factory).toHaveBeenCalledWith({
      stream,
      isEnabled: true,
      isSilent: false,
      redirectStdout: true,
      redirectStderr: true,
    });
    expect(animation.start).toHaveBeenCalledWith('Generating declarations');
    expect(animation.succeed).toHaveBeenCalledWith('Generating declarations succeeded in 1.23s');
    expect(animation.fail).not.toHaveBeenCalled();
  });

  it('persists the failed elapsed time without stopping twice', () => {
    const animation = { start: jest.fn(), stop: jest.fn(), succeed: jest.fn(), fail: jest.fn() };
    let time = 2000;
    const progress = createCommandProgress(
      REAL_RUN,
      ttyStream(),
      () => animation,
      () => time,
    );

    progress.start('Updating configuration');
    time += 456;
    progress.fail();
    progress.succeed();

    expect(animation.fail).toHaveBeenCalledWith('Updating configuration failed in 0.46s');
    expect(animation.succeed).not.toHaveBeenCalled();
    expect(animation.stop).not.toHaveBeenCalled();
  });

  it.each([
    ['dry-run', { ...REAL_RUN, dryRun: true }],
    ['quiet mode', { ...REAL_RUN, quiet: true }],
    ['verbose mode', { ...REAL_RUN, verbose: 1 }],
  ])('does not construct a spinner for %s', (_name, global) => {
    const factory = jest.fn();
    const progress = createCommandProgress(global, ttyStream(), factory);

    progress.start('Generating declarations');
    progress.succeed();
    expect(factory).not.toHaveBeenCalled();
  });

  it('does not construct a spinner for a non-TTY stream', () => {
    const factory = jest.fn();
    const progress = createCommandProgress(REAL_RUN, { isTTY: false, write: jest.fn() }, factory);

    progress.start('Generating declarations');
    progress.succeed();
    expect(factory).not.toHaveBeenCalled();
  });

  it('does not construct a spinner for a dumb terminal', () => {
    const previousTerm = process.env.TERM;
    process.env.TERM = 'dumb';
    try {
      const factory = jest.fn();
      const progress = createCommandProgress(REAL_RUN, ttyStream(), factory);

      progress.start('Generating declarations');
      progress.succeed();
      expect(factory).not.toHaveBeenCalled();
    } finally {
      if (previousTerm === undefined) {
        delete process.env.TERM;
      } else {
        process.env.TERM = previousTerm;
      }
    }
  });

  it('contains renderer failures so they cannot change the command outcome', () => {
    const animation = {
      start: jest.fn(() => {
        throw new Error('start failed');
      }),
      stop: jest.fn(() => {
        throw new Error('stop failed');
      }),
      succeed: jest.fn(),
      fail: jest.fn(),
    };
    const progress = createCommandProgress(REAL_RUN, ttyStream(), () => animation);

    expect(() => progress.start('Generating declarations')).not.toThrow();
    expect(() => progress.succeed()).not.toThrow();
  });
});
