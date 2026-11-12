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

import { createSpinner, spinners } from '../../src/spinner';
import type { Spinner, SpinnerOptions, WritableStreamLike } from '../../src/spinner';

const ERASE_LINE = '\r\u001b[2K';
const CURSOR_HIDE = '\u001b[?25l';
const CURSOR_SHOW = '\u001b[?25h';

const TWO_FRAMES = { frames: ['a', 'b'], interval: 50 } as const;

class FakeStream implements WritableStreamLike {
  public readonly chunks: string[] = [];

  constructor(public readonly isTTY: boolean = true) {}

  write(chunk: string): boolean {
    this.chunks.push(chunk);
    return true;
  }

  get output(): string {
    return this.chunks.join('');
  }
}

describe('spinner', () => {
  let savedEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    savedEnv = { ...process.env };
    delete process.env.NO_COLOR;
    delete process.env.CLICOLOR_FORCE;
    process.env.TERM = 'xterm-256color';
    jest.useFakeTimers();
  });

  afterEach(() => {
    process.env = savedEnv;
    jest.useRealTimers();
  });

  describe('animation', () => {
    it('paints the first frame immediately and advances on the interval', () => {
      process.env.NO_COLOR = '1';
      const stream = new FakeStream();
      const spinner = createSpinner({ stream, spinner: TWO_FRAMES, text: 'work' });
      spinner.start();
      expect(stream.output).toContain(CURSOR_HIDE);
      expect(stream.output).toContain('a work');
      jest.advanceTimersByTime(50);
      expect(stream.output).toContain('b work');
      expect(spinner.isSpinning).toBe(true);
      spinner.stop();
    });

    it('honours the interval option over the spinner definition interval', () => {
      process.env.NO_COLOR = '1';
      const stream = new FakeStream();
      const spinner = createSpinner({ stream, spinner: TWO_FRAMES, interval: 10, text: 'work' });
      spinner.start();
      jest.advanceTimersByTime(10);
      expect(stream.output).toContain('b work');
      spinner.stop();
    });

    it('start() while spinning does not create a second timer', () => {
      const stream = new FakeStream();
      const spinner = createSpinner({ stream, spinner: TWO_FRAMES });
      spinner.start();
      spinner.start();
      expect(jest.getTimerCount()).toBe(1);
      spinner.stop();
      expect(jest.getTimerCount()).toBe(0);
    });

    it('start(text) replaces the current text', () => {
      const spinner = createSpinner({ stream: new FakeStream(), spinner: TWO_FRAMES });
      spinner.start('one');
      expect(spinner.text).toBe('one');
      spinner.start('two');
      expect(spinner.text).toBe('two');
      spinner.stop();
    });

    it('the text setter is reflected in later frames', () => {
      process.env.NO_COLOR = '1';
      const stream = new FakeStream();
      const spinner = createSpinner({ stream, spinner: TWO_FRAMES, text: 'one' });
      spinner.start();
      spinner.text = 'two';
      jest.advanceTimersByTime(50);
      expect(stream.output).toContain('two');
      spinner.stop();
    });

    it('stop() erases the line, restores the cursor and writes no final text', () => {
      process.env.NO_COLOR = '1';
      const stream = new FakeStream();
      const spinner = createSpinner({ stream, spinner: TWO_FRAMES, text: 'work' });
      spinner.start();
      spinner.stop();
      expect(stream.output.endsWith(ERASE_LINE + CURSOR_SHOW)).toBe(true);
      expect(spinner.isSpinning).toBe(false);
      const chunkCount = stream.chunks.length;
      jest.advanceTimersByTime(200);
      expect(stream.chunks.length).toBe(chunkCount);
    });

    it('stop() without start() is a no-op', () => {
      const stream = new FakeStream();
      createSpinner({ stream, spinner: TWO_FRAMES }).stop();
      expect(stream.output).toBe('');
    });

    it('clear() erases the line and keeps spinning', () => {
      const stream = new FakeStream();
      const spinner = createSpinner({ stream, spinner: TWO_FRAMES });
      spinner.start();
      spinner.clear();
      expect(stream.chunks[stream.chunks.length - 1]).toBe(ERASE_LINE);
      expect(spinner.isSpinning).toBe(true);
      expect(jest.getTimerCount()).toBe(1);
      spinner.stop();
    });

    it('render() is a no-op when not spinning', () => {
      const stream = new FakeStream();
      createSpinner({ stream, spinner: TWO_FRAMES }).render();
      expect(stream.output).toBe('');
    });
  });

  describe('frame composition', () => {
    it('frame() includes indent and prefixText and cycles frames', () => {
      process.env.NO_COLOR = '1';
      const spinner = createSpinner({
        stream: new FakeStream(),
        spinner: TWO_FRAMES,
        text: 'work',
        prefixText: 'pre',
        indent: 2,
      });
      expect(spinner.frame()).toBe('  pre a work');
      expect(spinner.frame()).toBe('  pre b work');
      expect(spinner.frame()).toBe('  pre a work');
    });

    it('uses colors on a color-capable stream', () => {
      const stream = new FakeStream();
      const spinner = createSpinner({ stream, spinner: TWO_FRAMES });
      expect(spinner.frame()).toContain('\u001b[36m');
    });

    it('the color option selects the frame color', () => {
      const spinner = createSpinner({ stream: new FakeStream(), spinner: TWO_FRAMES, color: 'red' });
      expect(spinner.frame()).toContain('\u001b[31m');
    });

    it('NO_COLOR disables colors but not the animation', () => {
      process.env.NO_COLOR = '1';
      const stream = new FakeStream();
      const spinner = createSpinner({ stream, spinner: TWO_FRAMES, text: 'work' });
      spinner.start();
      expect(stream.output).toContain('a work');
      expect(stream.output).not.toContain('[36m');
      spinner.stop();
    });

    it('rejects an empty frame list', () => {
      expect(() => createSpinner({ stream: new FakeStream(), spinner: { frames: [], interval: 10 } })).toThrow(
        /frames/,
      );
    });

    it('presets expose the cli-spinners data shape', () => {
      expect(spinners.dots.frames).toHaveLength(10);
      expect(spinners.dots.interval).toBe(80);
      expect(spinners.line.frames).toHaveLength(4);
      expect(spinners.line.interval).toBe(130);
    });
  });

  describe('persisted lines', () => {
    it('succeed() persists a check line and stops the animation', () => {
      process.env.NO_COLOR = '1';
      const stream = new FakeStream();
      const spinner = createSpinner({ stream, spinner: TWO_FRAMES, text: 'task' });
      spinner.start();
      spinner.succeed('done');
      expect(stream.output.endsWith('✓ done\n')).toBe(true);
      expect(spinner.isSpinning).toBe(false);
      expect(jest.getTimerCount()).toBe(0);
      expect(stream.output).toContain(CURSOR_SHOW);
    });

    it('fail(), warn() and info() persist their symbols', () => {
      process.env.NO_COLOR = '1';
      const stream = new FakeStream();
      const spinner = createSpinner({ stream, spinner: TWO_FRAMES });
      spinner.fail('bad');
      spinner.warn('careful');
      spinner.info('fyi');
      expect(stream.output).toBe('✗ bad\n⚠ careful\nℹ fyi\n');
    });

    it('stopAndPersist() uses the custom symbol and defaults to the current text', () => {
      const stream = new FakeStream();
      const spinner = createSpinner({ stream, spinner: TWO_FRAMES, text: 'here' });
      spinner.stopAndPersist({ symbol: '→' });
      spinner.stopAndPersist({ text: 'plain' });
      expect(stream.output).toBe('→ here\nplain\n');
    });

    it('persisted lines include indent and prefixText', () => {
      process.env.NO_COLOR = '1';
      const stream = new FakeStream();
      const spinner = createSpinner({ stream, spinner: TWO_FRAMES, prefixText: 'p', indent: 1 });
      spinner.succeed('x');
      expect(stream.output).toBe(' p ✓ x\n');
    });

    it('defaults to process.stderr', () => {
      const writeSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
      const spinner = createSpinner({ isEnabled: true, spinner: TWO_FRAMES });
      spinner.start();
      expect(writeSpy).toHaveBeenCalled();
      spinner.stop();
      writeSpy.mockRestore();
    });
  });

  describe('environment fallbacks', () => {
    it('a non-TTY stream disables animation but persists outcome lines', () => {
      process.env.NO_COLOR = '1';
      const stream = new FakeStream(false);
      const spinner = createSpinner({ stream, spinner: TWO_FRAMES });
      expect(spinner.isEnabled).toBe(false);
      spinner.start();
      expect(stream.output).toBe('');
      expect(spinner.isSpinning).toBe(false);
      spinner.succeed('ok');
      expect(stream.output).toBe('✓ ok\n');
    });

    it('TERM=dumb disables animation by default', () => {
      process.env.TERM = 'dumb';
      const spinner = createSpinner({ stream: new FakeStream(), spinner: TWO_FRAMES });
      expect(spinner.isEnabled).toBe(false);
    });

    it('isSilent suppresses every write, including persisted lines', () => {
      const stream = new FakeStream();
      const spinner = createSpinner({ stream, spinner: TWO_FRAMES, isSilent: true });
      spinner.start();
      spinner.succeed('quiet');
      spinner.stopAndPersist({ text: 'quiet' });
      expect(stream.output).toBe('');
      expect(spinner.isSpinning).toBe(false);
    });
  });

  describe('stream redirection', () => {
    let activeSpinners: Spinner[];
    let originalStdoutWrite: NodeJS.WriteStream['write'];
    let originalStderrWrite: NodeJS.WriteStream['write'];
    let originalStdoutTTY: boolean | undefined;
    let originalStderrTTY: boolean | undefined;
    let stdoutSinkWrite: NodeJS.WriteStream['write'];
    let stderrSinkWrite: NodeJS.WriteStream['write'];
    let stdoutChunks: string[];
    let stderrChunks: string[];

    function setIsTTY(stream: NodeJS.WriteStream, value: boolean | undefined): void {
      Object.defineProperty(stream, 'isTTY', { configurable: true, writable: true, value });
    }

    function spin(options: SpinnerOptions): Spinner {
      const spinner = createSpinner({ spinner: TWO_FRAMES, ...options });
      activeSpinners.push(spinner);
      return spinner;
    }

    beforeEach(() => {
      process.env.NO_COLOR = '1';
      activeSpinners = [];
      stdoutChunks = [];
      stderrChunks = [];
      originalStdoutWrite = process.stdout.write;
      originalStderrWrite = process.stderr.write;
      originalStdoutTTY = process.stdout.isTTY;
      originalStderrTTY = process.stderr.isTTY;
      stdoutSinkWrite = ((chunk: string | Uint8Array): boolean => {
        stdoutChunks.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString());
        return true;
      }) as unknown as NodeJS.WriteStream['write'];
      stderrSinkWrite = ((chunk: string | Uint8Array): boolean => {
        stderrChunks.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString());
        return true;
      }) as unknown as NodeJS.WriteStream['write'];
      process.stdout.write = stdoutSinkWrite;
      process.stderr.write = stderrSinkWrite;
    });

    afterEach(() => {
      for (const spinner of activeSpinners) {
        spinner.stop();
      }
      process.stdout.write = originalStdoutWrite;
      process.stderr.write = originalStderrWrite;
      setIsTTY(process.stdout, originalStdoutTTY);
      setIsTTY(process.stderr, originalStderrTTY);
    });

    it('erases, forwards and redraws around foreign stderr writes', () => {
      setIsTTY(process.stderr, true);
      const stream = new FakeStream();
      spin({ stream, text: 'work', redirectStderr: true }).start();
      const chunkCount = stream.chunks.length;

      process.stderr.write('logger line\n');

      expect(stderrChunks).toEqual(['logger line\n']);
      expect(stream.chunks.slice(chunkCount)).toEqual([ERASE_LINE, 'b work']);
    });

    it('erases, forwards and redraws around foreign stdout writes', () => {
      setIsTTY(process.stdout, true);
      const stream = new FakeStream();
      spin({ stream, text: 'work', redirectStdout: true }).start();
      const chunkCount = stream.chunks.length;

      process.stdout.write('console line\n');

      expect(stdoutChunks).toEqual(['console line\n']);
      expect(stream.chunks.slice(chunkCount)).toEqual([ERASE_LINE, 'b work']);
    });

    it('bypasses interception for repaints on the intercepted spinner stream', () => {
      setIsTTY(process.stderr, true);
      const spinner = spin({ stream: process.stderr, text: 'work', hideCursor: false, redirectStderr: true });
      spinner.start();
      expect(stderrChunks).toEqual([ERASE_LINE + 'a work']);

      stderrChunks = [];
      jest.advanceTimersByTime(50);
      expect(stderrChunks).toEqual([ERASE_LINE + 'b work']);

      stderrChunks = [];
      process.stderr.write('logger line\n');
      expect(stderrChunks).toEqual([ERASE_LINE, 'logger line\n', 'a work']);
    });

    it('forwards empty chunks without adding a newline or repainting', () => {
      setIsTTY(process.stderr, true);
      const stream = new FakeStream();
      spin({ stream, text: 'work', redirectStderr: true }).start();
      const chunkCount = stream.chunks.length;

      process.stderr.write('');

      expect(stderrChunks).toEqual(['']);
      expect(stream.chunks).toHaveLength(chunkCount);
    });

    it('terminates a partial foreign line before redrawing the frame', () => {
      setIsTTY(process.stderr, true);
      const stream = new FakeStream();
      spin({ stream, text: 'work', redirectStderr: true }).start();
      const chunkCount = stream.chunks.length;

      process.stderr.write('partial');

      expect(stderrChunks).toEqual(['partial', '\n']);
      expect(stream.chunks.slice(chunkCount)).toEqual([ERASE_LINE, 'b work']);
    });

    it('restores the original writers before persisting an outcome', () => {
      setIsTTY(process.stderr, true);
      const stream = new FakeStream();
      const spinner = spin({ stream, text: 'work', redirectStderr: true });
      spinner.start();
      expect(process.stderr.write).not.toBe(stderrSinkWrite);

      spinner.succeed('done');
      expect(process.stderr.write).toBe(stderrSinkWrite);
      expect(stream.output.endsWith('✓ done\n')).toBe(true);
      const chunkCount = stream.chunks.length;
      process.stderr.write('after\n');
      expect(stderrChunks).toEqual(['after\n']);
      expect(stream.chunks).toHaveLength(chunkCount);
    });

    it('reinstalls interception when restarted after stop', () => {
      setIsTTY(process.stderr, true);
      const stream = new FakeStream();
      const spinner = spin({ stream, text: 'work', redirectStderr: true });
      spinner.start();
      spinner.stop();
      expect(process.stderr.write).toBe(stderrSinkWrite);

      spinner.start();
      expect(process.stderr.write).not.toBe(stderrSinkWrite);
      process.stderr.write('again\n');
      expect(stderrChunks).toEqual(['again\n']);
    });

    it('never intercepts a non-TTY process stream', () => {
      setIsTTY(process.stdout, false);
      const stream = new FakeStream();
      spin({ stream, text: 'work', redirectStdout: true }).start();
      const chunkCount = stream.chunks.length;

      expect(process.stdout.write).toBe(stdoutSinkWrite);
      process.stdout.write('piped\n');
      expect(stdoutChunks).toEqual(['piped\n']);
      expect(stream.chunks).toHaveLength(chunkCount);
    });

    it('does not intercept when animation is disabled', () => {
      setIsTTY(process.stderr, true);
      const stream = new FakeStream(false);
      spin({ stream, text: 'work', redirectStderr: true }).start();

      expect(process.stderr.write).toBe(stderrSinkWrite);
      process.stderr.write('plain\n');
      expect(stderrChunks).toEqual(['plain\n']);
      expect(stream.output).toBe('');
    });

    it('does not intercept unless redirection is explicitly enabled', () => {
      setIsTTY(process.stderr, true);
      const stream = new FakeStream();
      spin({ stream, text: 'work' }).start();
      const chunkCount = stream.chunks.length;

      expect(process.stderr.write).toBe(stderrSinkWrite);
      process.stderr.write('plain\n');
      expect(stderrChunks).toEqual(['plain\n']);
      expect(stream.chunks).toHaveLength(chunkCount);
    });

    it('rejects stacked redirection and releases ownership on stop', () => {
      setIsTTY(process.stderr, true);
      const first = spin({ stream: new FakeStream(), redirectStderr: true });
      const second = spin({ stream: new FakeStream(), redirectStderr: true });
      first.start();

      expect(() => second.start()).toThrow(/one spinner/);
      expect(second.isSpinning).toBe(false);
      expect(first.isSpinning).toBe(true);

      first.stop();
      second.start();
      expect(second.isSpinning).toBe(true);
      expect(process.stderr.write).not.toBe(stderrSinkWrite);
    });
  });
});
