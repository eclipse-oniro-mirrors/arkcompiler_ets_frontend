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

/** Frame sequence and repaint cadence, in the cli-spinners data shape. */
export interface SpinnerDefinition {
  readonly frames: readonly string[];
  readonly interval: number;
}

/** Frame color names, a dependency-free subset of the chalk vocabulary. */
export type SpinnerColor = 'black' | 'red' | 'green' | 'yellow' | 'blue' | 'magenta' | 'cyan' | 'white' | 'gray';

/** The minimal writable-stream surface the spinner needs; NodeJS.WriteStream satisfies it. */
export interface WritableStreamLike {
  write(chunk: string): unknown;
  readonly isTTY?: boolean | undefined;
}

export interface SpinnerOptions {
  /** Initial text rendered after the frame. */
  readonly text?: string;
  /** Output stream; defaults to process.stderr (progress is diagnostics, not result output). */
  readonly stream?: WritableStreamLike;
  /** Frame sequence; defaults to braille dots, or ASCII lines when Unicode is unsupported. */
  readonly spinner?: SpinnerDefinition;
  /** Frame color; defaults to cyan. Colors are only used on color-capable streams. */
  readonly color?: SpinnerColor;
  /** Static text placed before the frame on every repaint. */
  readonly prefixText?: string;
  /** Leading spaces before every repaint. */
  readonly indent?: number;
  /** Repaint cadence override in milliseconds; defaults to the spinner definition's interval. */
  readonly interval?: number;
  /** Hide the cursor while spinning; defaults to true. */
  readonly hideCursor?: boolean;
  /** Animation switch; defaults to stream.isTTY && TERM !== 'dumb'. */
  readonly isEnabled?: boolean;
  /** Suppress every write, including the persisted succeed/fail lines. */
  readonly isSilent?: boolean;
  /**
   * While spinning, intercept writes to a TTY process.stdout so foreign output
   * (console.log, loggers) stays above the frame. Each write erases the frame,
   * forwards the chunk, then redraws the frame. Non-TTY streams are never
   * touched. Original writers are restored on stop(). At most one spinner may
   * redirect at a time. Defaults to false.
   */
  readonly redirectStdout?: boolean;
  /** Same as redirectStdout, for process.stderr. */
  readonly redirectStderr?: boolean;
}

export interface StopAndPersistOptions {
  /** Symbol prefix; omit to persist plain text without a symbol. */
  readonly symbol?: string;
  /** Line text; defaults to the spinner's current text. */
  readonly text?: string;
}
