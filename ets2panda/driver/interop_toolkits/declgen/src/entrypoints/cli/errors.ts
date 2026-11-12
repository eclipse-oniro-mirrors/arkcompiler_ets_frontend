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
 * Exit-code categories. The README "Exit codes" section is the specification;
 * this file keeps the classes in sync with it.
 *
 *   usage    (2)  the command line itself is wrong — nothing ran
 *   config   (3)  project configuration / environment is wrong
 *   internal (3)  tool bug or unexpected failure
 *   source   (1)  an input source could not be parsed or generated; this is
 *                 the "normal failure" of the tool (source warnings exit 0)
 *
 * `--help` / `--version` are control flow, not diagnostics: they are answered
 * before any validation and always exit 0, so they never appear here.
 */

/**
 * The four documented exit codes, keyed by failure category. The values match
 * the README "Exit codes" table one to one.
 *
 * A regular enum on purpose, not a `const enum`: the members stay available
 * at runtime (reverse mapping for diagnostics), while per-file transpilers
 * (ts-jest `isolatedModules`, babel, swc) cannot inline a `const enum` that
 * is used across module boundaries.
 */
export enum ExitCode {
  /** Success. Source warnings also land here: they do not fail the run. */
  SUCCESS = 0,
  /** An input source failed to parse or generate — the tool's "normal failure". */
  SOURCE = 1,
  /** The command line itself is wrong: unknown option, bad value, conflicting arguments. Nothing ran. */
  USAGE = 2,
  /** Configuration, environment or internal failure (tool bug). */
  CONFIG = 3,
}

/**
 * Error that maps directly onto a documented exit code. Anything thrown from
 * the command layer must be a `CliError`; anything else is reported as an
 * internal failure (exit 3).
 */
export class CliError extends Error {
  constructor(
    message: string,
    readonly exitCode: ExitCode,
    readonly hint?: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

/** Invalid command line: unknown option, wrong argument count, bad value. */
export class UsageError extends CliError {
  constructor(message: string, hint?: string) {
    super(message, ExitCode.USAGE, hint);
  }
}

/** Missing or inconsistent project configuration / environment. */
export class ConfigError extends CliError {
  constructor(message: string, hint?: string) {
    super(message, ExitCode.CONFIG, hint);
  }
}

/**
 * The invoked behavior is not implemented. Internal category (exit 3): the
 * tool lacks the capability — the user did nothing wrong. `gen` raises this
 * on real (non-dry-run) runs until declaration generation lands.
 */
export class NotImplementedError extends CliError {
  constructor(message: string, hint?: string) {
    super(message, ExitCode.CONFIG, hint);
  }
}

/**
 * Internal control-flow signal, not a diagnostic: output was already produced
 * (help text, rendered findings), so `report()` must not print anything more
 * — the run stops with the carried exit code. Thrown by `run.ts` (help) and
 * by the command handlers after they rendered a failure themselves.
 */
export class SilentExit extends Error {
  constructor(readonly exitCode: ExitCode) {
    super('silent exit');
    this.name = 'SilentExit';
  }
}

/**
 * An input source failed to parse or generate (static or dynamic declaration
 * generation). Exit 1: the inputs are wrong, which is the tool's "normal
 * failure" — not a usage mistake (2) and not a crash (3). Source-level
 * *warnings* do not raise this; they keep the run successful (exit 0).
 */
export class SourceError extends CliError {
  constructor(message: string, hint?: string) {
    super(message, ExitCode.SOURCE, hint);
  }
}
