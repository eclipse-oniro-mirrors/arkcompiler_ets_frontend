# Spinner

A zero-dependency, [ora](https://www.npmjs.com/package/ora)-inspired terminal
spinner for CLI progress output. It lives in `common` so every interop toolkit
(declgen, gluegen, future CLIs) can share one implementation.

**CLI integration:** `interop-decl` consumes this module at its command
boundary. Progress rendering remains a process-boundary concern (see
"Integration notes"); library code stays renderer-agnostic.

## Quick start

```ts
import { spinner } from '@interop-toolkits/common';

const progress = spinner.createSpinner({ text: 'resolving dependencies' }).start();

// ... work ...
progress.text = 'generating declarations';
// ... work ...

progress.succeed('declgen finished in 3.8s'); // stops the animation, persists "✓ declgen finished in 3.8s"
```

Three environment behaviors, decided automatically:

| Environment                            | Behavior                                                                              |
| -------------------------------------- | ------------------------------------------------------------------------------------- |
| TTY stream (default: `process.stderr`) | Braille animation repainted in place, cursor hidden while spinning                    |
| Non-TTY stream (pipes, CI)             | No animation; `succeed()`/`fail()`/`warn()`/`info()` still print one line per outcome |
| `isSilent: true`                       | No output at all (e.g. a `--quiet` flag)                                              |

## API

### `createSpinner(options?)` / `new Spinner(options?)`

| Option           | Type                 | Default                                             | Meaning                                                                 |
| ---------------- | -------------------- | --------------------------------------------------- | ----------------------------------------------------------------------- |
| `text`           | `string`             | `''`                                                | Text rendered after the frame                                           |
| `stream`         | `WritableStreamLike` | `process.stderr`                                    | Output stream; injectable for tests                                     |
| `spinner`        | `SpinnerDefinition`  | `spinners.dots`, or `spinners.line` without Unicode | Frame sequence + interval, cli-spinners data shape                      |
| `color`          | `SpinnerColor`       | `'cyan'`                                            | Frame color, one of black/red/green/yellow/blue/magenta/cyan/white/gray |
| `prefixText`     | `string`             | `''`                                                | Static text before the frame on every repaint                           |
| `indent`         | `number`             | `0`                                                 | Leading spaces on every repaint                                         |
| `interval`       | `number`             | the definition's interval                           | Repaint cadence override in ms                                          |
| `hideCursor`     | `boolean`            | `true`                                              | Hide the cursor while spinning                                          |
| `isEnabled`      | `boolean`            | `stream.isTTY && TERM !== 'dumb'`                   | Animation switch                                                        |
| `isSilent`       | `boolean`            | `false`                                             | Suppress **every** write, including persisted lines                     |
| `redirectStdout` | `boolean`            | `false`                                             | Keep foreign `process.stdout` writes above the frame while spinning     |
| `redirectStderr` | `boolean`            | `false`                                             | Keep foreign `process.stderr` writes above the frame while spinning     |

### Instance

| Member                                                           | Description                                                                                             |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `start(text?)`                                                   | Starts the animation. Retexts/repaints when already spinning; never throws on a non-TTY stream          |
| `stop()`                                                         | Stops the animation, erases the frame line, restores the cursor. No final text; no-op without `start()` |
| `stopAndPersist({ symbol?, text? })`                             | Stops and persists one line: indent + prefixText + symbol + text. Prints even when disabled             |
| `succeed(text?)` / `fail(text?)` / `warn(text?)` / `info(text?)` | `stopAndPersist` with a colored outcome symbol: `✓` green, `✗` red, `⚠` yellow, `ℹ` blue              |
| `clear()`                                                        | Erases the frame line but keeps the animation running                                                   |
| `render()`                                                       | Repaints immediately; only meaningful while spinning                                                    |
| `frame()`                                                        | Returns the next full frame line and advances the frame index (custom rendering, tests)                 |
| `isSpinning` / `isEnabled` / `isSilent`                          | Read-only state                                                                                         |
| `text` / `prefixText` / `color`                                  | Read/write; later repaints pick up new values                                                           |

`spinners.dots` (10 braille frames, 80 ms) and `spinners.line` (4 ASCII frames,
130 ms) are exported presets; any custom `SpinnerDefinition` is accepted.

Exported types: `SpinnerOptions`, `SpinnerDefinition`, `SpinnerColor`,
`StopAndPersistOptions`, `WritableStreamLike`.

## Behavior contract

- **Persisted lines always print** (unless silent), even when animation is
  disabled — piped/CI runs keep one line per outcome.
- **The repaint timer is `unref()`'d**: a forgotten `stop()` never keeps the
  process alive. Cursor visibility is restored on every stop path.
- **No second timer** on repeated `start()`; `stop()` without `start()` is a
  no-op; `stopAndPersist()` works without `start()`.
- **Environment variables**, same semantics as the CLI output helpers:
  `CLICOLOR_FORCE` forces colors on, `NO_COLOR` disables them, `TERM=dumb`
  disables both colors and animation.
- **Unicode fallback** (is-unicode-supported heuristics): legacy Windows
  terminals get `spinners.line` and ASCII-era outcome symbols (`√`, `×`, `‼`,
  `i`) instead of the Unicode defaults.
- **Single-line text only**: erasing covers exactly the current terminal line.
  Multi-line progress UIs are out of scope.
- **Opt-in stream redirection**: `redirectStdout` and `redirectStderr` keep
  console/logger output above the frame. They never intercept file/pipe
  streams, and stopping restores the original writers.

## Keeping logs above the spinner

Enable redirection for the process streams used by `console.*` or a logger:

```ts
const progress = spinner
  .createSpinner({
    text: 'generating declarations',
    redirectStdout: true,
    redirectStderr: true,
  })
  .start();

console.log('resolving dependencies'); // stdout: forwarded above the frame
console.error('recoverable warning'); // stderr: forwarded above the frame

progress.succeed('done'); // restores both original writers before printing
```

For every non-empty intercepted write, the spinner synchronously performs:

1. Erase its current frame line through its own output stream.
2. Forward the original chunk and write arguments to their original stream.
3. Redraw the current frame at the bottom.

The frame therefore remains the last terminal line while ordinary output
accumulates above it. This catches direct `stream.write` calls as well as
`console.*` and loggers that write to either process stream.

Redirection has these boundaries:

- It is installed only by `start()` on an enabled, non-silent spinner, and each
  process stream is intercepted only when **that stream itself is a TTY**. A
  stdout redirected to a file or pipe is never modified with frame bytes.
- `stop()` and every `stopAndPersist()` outcome restore the exact original
  `write` functions. A later `start()` installs redirection again.
- A foreign chunk without a trailing newline is terminated with one before the
  frame is redrawn, so partial output and the frame cannot share a line. Empty
  chunks are forwarded without adding a newline or repainting.
- Only one spinner may own redirection at a time, preventing stacked monkey
  patches; a second redirecting `start()` throws until the owner stops.
- Each intercepted write adds an erase and a frame redraw. Extremely chatty
  loggers may therefore cause additional terminal output.

This follows Rich Live's `redirect_stdout` / `redirect_stderr` model, with
opt-in defaults to preserve the behavior of existing consumers.

## Industry alignment

The public surface mirrors ora so that anyone who has used ora (or
cli-spinners/log-symbols data) is already familiar with it:

| ora                                                                                                                               | this module                                       |
| --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `ora(text)` / `ora(options)`                                                                                                      | `createSpinner(text-bearing options)`             |
| `stream`, `spinner`, `color`, `prefixText`, `indent`, `interval`, `hideCursor`, `isEnabled`, `isSilent`                           | same names, same semantics                        |
| `start` / `stop` / `stopAndPersist` / `succeed` / `fail` / `warn` / `info` / `clear` / `render` / `frame` / `isSpinning` / `text` | same                                              |
| cli-spinners registry                                                                                                             | two built-in presets + custom `SpinnerDefinition` |
| log-symbols                                                                                                                       | built-in outcome symbols with Unicode fallback    |

Deliberate deviations:

- **No dependencies**: no chalk (fixed 9-color subset), no cli-spinners/log-symbols
  packages, no log-update (single-line contract), no `discardStdin`
  (interactive-prompt feature, out of scope).
- Factory + injectable `WritableStreamLike` (`write` + `isTTY`) so tests never
  touch real TTYs.

## Testing

`npm test` in `common` runs 34 cases in `test/ut/spinner.test.ts`: animation
timing (jest fake timers), frame composition, persisted lines, environment
fallbacks, and stdout/stderr redirection (including writer restoration, TTY
gating, partial lines, reentrant repaint protection, and stacked-instance
rejection). Consumers can reuse the test pattern:

```ts
class FakeStream implements WritableStreamLike {
  readonly chunks: string[] = [];
  constructor(readonly isTTY = true) {}
  write(chunk: string): boolean {
    this.chunks.push(chunk);
    return true;
  }
  get output(): string {
    return this.chunks.join('');
  }
}
```

## Integration notes

`interop-decl` wires the spinner through its CLI presenter and command wrapper.
It constructs no spinner for dry-run, quiet, verbose, non-TTY or dumb-terminal
runs, and uses one `try/finally`-owned instance for each top-level command.

A consumer CLI should own the spinner at its boundary, not inside library
pipelines: libraries report progress through presentation-neutral events
(stage names, counters), and a boundary adapter maps them onto
`start`/`text`/`succeed`/`fail`, wrapping the run in `try/finally` so the
spinner always stops and restores the cursor plus any redirected writers. Exit
codes and error propagation stay outside the spinner; its writes must never
change a run's outcome.
