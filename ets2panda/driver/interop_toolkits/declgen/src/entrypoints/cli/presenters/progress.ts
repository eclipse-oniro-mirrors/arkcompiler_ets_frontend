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

import { spinner } from '@interop-toolkits/common';

import type { GlobalFlags } from '../context';

/** Terminal-progress session owned by one top-level CLI command. */
export interface CommandProgress {
  start(text: string): void;
  succeed(): void;
  fail(): void;
}

export type CommandProgressFactory = (global: GlobalFlags) => CommandProgress;

interface SpinnerLike {
  start(text?: string): unknown;
  stop(): unknown;
  succeed(text?: string): unknown;
  fail(text?: string): unknown;
}

type SpinnerFactory = (options: spinner.SpinnerOptions) => SpinnerLike;

const NO_PROGRESS: CommandProgress = {
  start: () => undefined,
  succeed: () => undefined,
  fail: () => undefined,
};

/**
 * Creates the CLI renderer without leaking the common Spinner into command code.
 * Animation is deliberately limited to an interactive, non-verbose real run.
 */
export function createCommandProgress(
  global: GlobalFlags,
  stream: spinner.WritableStreamLike = process.stderr,
  createSpinner: SpinnerFactory = spinner.createSpinner,
  now: () => number = (): number => performance.now(),
): CommandProgress {
  if (global.dryRun || global.quiet || global.verbose > 0 || stream.isTTY !== true || process.env.TERM === 'dumb') {
    return NO_PROGRESS;
  }

  let animation: SpinnerLike;
  try {
    animation = createSpinner({
      stream,
      isEnabled: true,
      isSilent: false,
      redirectStdout: true,
      redirectStderr: true,
    });
  } catch {
    // Progress is best-effort UI and must never prevent the command from running.
    return NO_PROGRESS;
  }

  const stop = (): void => {
    try {
      animation.stop();
    } catch {
      // Cursor/writer restoration is best-effort and must not replace a command error.
    }
  };
  let startedAt: number | undefined;
  let currentText = '';
  const finish = (outcome: 'succeed' | 'fail'): void => {
    if (startedAt === undefined) {
      return;
    }
    const elapsed = ((now() - startedAt) / 1000).toFixed(2);
    startedAt = undefined;
    try {
      animation[outcome](`${currentText} ${outcome === 'succeed' ? 'succeeded' : 'failed'} in ${elapsed}s`);
    } catch {
      stop();
    }
  };
  return {
    start: (text: string): void => {
      try {
        currentText = text;
        startedAt = now();
        animation.start(text);
      } catch {
        startedAt = undefined;
        stop();
      }
    },
    succeed: () => finish('succeed'),
    fail: () => finish('fail'),
  };
}
