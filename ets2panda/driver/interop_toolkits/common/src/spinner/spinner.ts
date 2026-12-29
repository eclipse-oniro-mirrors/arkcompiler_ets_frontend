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

/*
 * A zero-dependency terminal spinner with an ora-shaped public API.
 *
 * Behavior contract (see README.md for the full reference):
 * - start() animates only when enabled (stream TTY by default) and not silent;
 *   it never throws on a non-TTY stream — it simply does nothing.
 * - succeed()/fail()/warn()/info()/stopAndPersist() persist their line even on
 *   a disabled spinner, so piped/CI runs still get one line per outcome.
 *   isSilent suppresses every write, including those persisted lines.
 * - The repaint timer is unref()'d: a forgotten stop() never keeps the process
 *   alive. Cursor visibility is restored on every stop path.
 * - Text is single-line; erasing covers exactly the current terminal line.
 * - Optional redirection intercepts TTY process stdout/stderr while spinning:
 *   foreign writes are forwarded above the frame, and the original writers
 *   are restored on every stop path.
 */

import type {
  SpinnerColor,
  SpinnerDefinition,
  SpinnerOptions,
  StopAndPersistOptions,
  WritableStreamLike,
} from './types';

const ERASE_LINE = '\r\u001b[2K';
const CURSOR_HIDE = '\u001b[?25l';
const CURSOR_SHOW = '\u001b[?25h';
const RESET = '\u001b[0m';

type StreamWrite = (chunk: string | Uint8Array, ...args: unknown[]) => unknown;

interface RedirectedStream {
  readonly stream: NodeJS.WriteStream;
  readonly originalWrite: NodeJS.WriteStream['write'];
}

/** Prevents stacked monkey patches when more than one spinner is active. */
let redirectOwner: object | undefined;

const COLOR_CODES: Record<SpinnerColor, string> = {
  black: '30',
  red: '31',
  green: '32',
  yellow: '33',
  blue: '34',
  magenta: '35',
  cyan: '36',
  white: '37',
  gray: '90',
};

/** The two offered presets, in the cli-spinners data shape. */
export const spinners: Record<'dots' | 'line', SpinnerDefinition> = {
  dots: { frames: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'], interval: 80 },
  line: { frames: ['-', '\\', '|', '/'], interval: 130 },
};

/**
 * Unicode capability detection, the is-unicode-supported heuristics: every
 * non-Windows terminal except the kernel console, and on Windows only the
 * terminals known to render Unicode.
 */
function isUnicodeSupported(env: NodeJS.ProcessEnv): boolean {
  if (process.platform !== 'win32') {
    return env.TERM !== 'linux';
  }
  return (
    env.WT_SESSION !== undefined ||
    env.TERM_PROGRAM === 'vscode' ||
    env.TERM_PROGRAM === 'Hyper' ||
    env.ConEmuTask === '{cmd::Cmder}' ||
    env.TERM === 'xterm-256color' ||
    env.TERM === 'alacritty'
  );
}

/** Outcome symbols with ASCII-era fallbacks, as log-symbols does. */
function defaultSymbols(unicodeSupported: boolean): Record<'succeed' | 'fail' | 'warn' | 'info', string> {
  return {
    succeed: unicodeSupported ? '✓' : '√',
    fail: unicodeSupported ? '✗' : '×',
    warn: unicodeSupported ? '⚠' : '‼',
    info: unicodeSupported ? 'ℹ' : 'i',
  };
}

/** Same environment semantics as the CLI output helpers: CLICOLOR_FORCE wins over NO_COLOR. */
function isColorEnabled(stream: WritableStreamLike, env: NodeJS.ProcessEnv): boolean {
  const force = env.CLICOLOR_FORCE;
  if (force !== undefined && force !== '' && force !== '0') {
    return true;
  }
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') {
    return false;
  }
  if (env.TERM === 'dumb') {
    return false;
  }
  return stream.isTTY === true;
}

export class Spinner {
  private readonly stream: WritableStreamLike;
  private readonly definition: SpinnerDefinition;
  private readonly interval: number;
  private readonly hideCursor: boolean;
  private readonly silent: boolean;
  private readonly enabled: boolean;
  private readonly colorEnabled: boolean;
  private readonly symbols: Record<'succeed' | 'fail' | 'warn' | 'info', string>;
  private readonly redirectStdout: boolean;
  private readonly redirectStderr: boolean;
  private readonly redirectedStreams: RedirectedStream[] = [];
  private readonly redirectToken = {};

  private _text: string;
  private _prefixText: string;
  private _color: SpinnerColor;
  private indent: number;
  private frameIndex = 0;
  private spinning = false;
  private cursorHidden = false;
  private timer: NodeJS.Timeout | undefined;
  private uiDepth = 0;

  constructor(options: SpinnerOptions = {}) {
    this.stream = options.stream ?? process.stderr;
    const unicodeSupported = isUnicodeSupported(process.env);
    this.definition = options.spinner ?? (unicodeSupported ? spinners.dots : spinners.line);
    if (this.definition.frames.length === 0) {
      throw new Error('spinner frames must not be empty');
    }
    this.interval = options.interval ?? this.definition.interval;
    this.hideCursor = options.hideCursor ?? true;
    this.silent = options.isSilent ?? false;
    this.enabled = options.isEnabled ?? (this.stream.isTTY === true && process.env.TERM !== 'dumb');
    this.redirectStdout = options.redirectStdout ?? false;
    this.redirectStderr = options.redirectStderr ?? false;
    this.colorEnabled = isColorEnabled(this.stream, process.env);
    this.symbols = defaultSymbols(unicodeSupported);
    this._text = options.text ?? '';
    this._prefixText = options.prefixText ?? '';
    this._color = options.color ?? 'cyan';
    this.indent = options.indent ?? 0;
  }

  get isSpinning(): boolean {
    return this.spinning;
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  get isSilent(): boolean {
    return this.silent;
  }

  get text(): string {
    return this._text;
  }

  set text(value: string) {
    this._text = value;
  }

  get prefixText(): string {
    return this._prefixText;
  }

  set prefixText(value: string) {
    this._prefixText = value;
  }

  get color(): SpinnerColor {
    return this._color;
  }

  set color(value: SpinnerColor) {
    this._color = value;
  }

  /** Starts the animation. Calling start() while spinning just retexts/repaints. */
  start(text?: string): this {
    if (text !== undefined) {
      this._text = text;
    }
    if (!this.enabled || this.silent) {
      return this;
    }
    if (this.spinning) {
      this.render();
      return this;
    }
    this.assertRedirectsAvailable();
    this.spinning = true;
    this.frameIndex = 0;
    if (this.hideCursor && !this.cursorHidden) {
      this.write(CURSOR_HIDE);
      this.cursorHidden = true;
    }
    this.render();
    this.timer = setInterval(() => this.render(), this.interval);
    this.timer.unref();
    this.installRedirects();
    return this;
  }

  /** Stops the animation and erases the frame line. No final text is written. */
  stop(): this {
    if (!this.spinning) {
      return this;
    }
    clearInterval(this.timer);
    this.timer = undefined;
    this.spinning = false;
    this.erase();
    this.showCursor();
    this.restoreRedirects();
    return this;
  }

  /**
   * Stops the animation and persists one line: indent + prefixText + symbol +
   * text. Writes even when the spinner is disabled; isSilent suppresses it.
   */
  stopAndPersist(options: StopAndPersistOptions = {}): this {
    const text = options.text ?? this._text;
    const symbol = options.symbol ?? '';
    this.stop();
    if (this.silent) {
      return this;
    }
    const indent = ' '.repeat(this.indent);
    const prefix = this._prefixText === '' ? '' : `${this._prefixText} `;
    const symbolText = symbol === '' ? '' : `${symbol} `;
    this.uiWrite(`${indent}${prefix}${symbolText}${text}\n`);
    return this;
  }

  succeed(text?: string): this {
    return this.persistWith(this.symbols.succeed, 'green', text);
  }

  fail(text?: string): this {
    return this.persistWith(this.symbols.fail, 'red', text);
  }

  warn(text?: string): this {
    return this.persistWith(this.symbols.warn, 'yellow', text);
  }

  info(text?: string): this {
    return this.persistWith(this.symbols.info, 'blue', text);
  }

  /** Erases the frame line but keeps the animation running. */
  clear(): this {
    if (this.spinning) {
      this.erase();
    }
    return this;
  }

  /** Repaints the current line immediately; only meaningful while spinning. */
  render(): this {
    if (!this.enabled || this.silent || !this.spinning) {
      return this;
    }
    this.write(ERASE_LINE + this.frame());
    return this;
  }

  /** Returns the next full frame line (and advances the frame index). */
  frame(): string {
    const frames = this.definition.frames;
    const frame = frames[this.frameIndex] ?? '';
    this.frameIndex = (this.frameIndex + 1) % frames.length;
    const indent = ' '.repeat(this.indent);
    const prefix = this._prefixText === '' ? '' : `${this._prefixText} `;
    const text = this._text === '' ? '' : ` ${this._text}`;
    return `${indent}${prefix}${this.paint(this._color, frame)}${text}`;
  }

  private persistWith(symbol: string, color: SpinnerColor, text?: string): this {
    return this.stopAndPersist({ symbol: this.paint(color, symbol), text: text ?? this._text });
  }

  private write(chunk: string): void {
    if (!this.silent) {
      this.uiWrite(chunk);
    }
  }

  /** Bypasses this spinner's own interceptors, including on process.stderr. */
  private uiWrite(chunk: string): void {
    this.uiDepth++;
    try {
      this.stream.write(chunk);
    } finally {
      this.uiDepth--;
    }
  }

  private redirectTargets(): NodeJS.WriteStream[] {
    const targets: NodeJS.WriteStream[] = [];
    if (this.redirectStdout && process.stdout.isTTY === true) {
      targets.push(process.stdout);
    }
    if (this.redirectStderr && process.stderr.isTTY === true) {
      targets.push(process.stderr);
    }
    return targets;
  }

  private assertRedirectsAvailable(): void {
    const owner = redirectOwner;
    if (this.redirectTargets().length > 0 && owner !== undefined && owner !== this.redirectToken) {
      throw new Error('only one spinner may redirect process stdout/stderr at a time');
    }
  }

  private installRedirects(): void {
    const targets = this.redirectTargets();
    if (targets.length === 0) {
      return;
    }
    redirectOwner = this.redirectToken;
    for (const stream of targets) {
      this.intercept(stream);
    }
  }

  private intercept(stream: NodeJS.WriteStream): void {
    const originalWrite = stream.write;
    const forward = originalWrite.bind(stream) as unknown as StreamWrite;
    this.redirectedStreams.push({ stream, originalWrite });
    stream.write = ((chunk: string | Uint8Array, ...rest: unknown[]): unknown => {
      if (this.uiDepth > 0 || !this.spinning || chunk.length === 0) {
        return forward(chunk, ...rest);
      }
      this.uiWrite(ERASE_LINE);
      const result = forward(chunk, ...rest);
      const endsWithNewline = typeof chunk === 'string' ? chunk.endsWith('\n') : chunk[chunk.length - 1] === 0x0a;
      if (!endsWithNewline) {
        forward('\n');
      }
      this.uiWrite(this.frame());
      return result;
    }) as unknown as NodeJS.WriteStream['write'];
  }

  private restoreRedirects(): void {
    for (const { stream, originalWrite } of this.redirectedStreams) {
      stream.write = originalWrite;
    }
    this.redirectedStreams.length = 0;
    if (redirectOwner === this.redirectToken) {
      redirectOwner = undefined;
    }
  }

  private erase(): void {
    this.write(ERASE_LINE);
  }

  private showCursor(): void {
    if (this.cursorHidden) {
      this.write(CURSOR_SHOW);
      this.cursorHidden = false;
    }
  }

  private paint(color: SpinnerColor, value: string): string {
    return this.colorEnabled ? `\u001b[${COLOR_CODES[color]}m${value}${RESET}` : value;
  }
}

/** Ora-style factory: createSpinner({ text: 'working' }).start(). */
export function createSpinner(options: SpinnerOptions = {}): Spinner {
  return new Spinner(options);
}
