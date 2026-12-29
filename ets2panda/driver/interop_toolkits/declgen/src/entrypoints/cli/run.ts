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
 * Commander-based command tree.
 *
 * Layout (declarative subcommands):
 *
 *   interop-decl
 *   ├── gen <entry-module>  (--project-dir, --product, --target)
 *   ├── add --file <path>... [--generate] (--entry-module, --project-dir, --product, --target)
 *   └── clean
 *       └── cache             (--project-dir)
 *
 * Commander parses known global options anywhere on the command line (it scans
 * the whole argv before dispatching to a subcommand), which is what the
 * "global options may appear anywhere" rule needs. `@<argfile>` expansion
 * happens before parsing. Parsing is asynchronous (`parseAsync`) because the
 * gen handlers await the project model load.
 *
 * Error reporting has two lanes (README "Exit codes"): CLI-local errors
 * (usage/config/source, the CliError family) render directly; everything
 * else — runner errors, model-load failures, unexpected crashes — bridges
 * through the diagnostic engine in report(): fromError → engine → drain →
 * CliEmitter (stderr) → deriveOutcome → exit code. The engine is fed by the
 * per-run RunDiagnostics sink the actions register their severity rules on.
 *
 * Every run closes with one debug summary line and a logger flush: command
 * actions write a run log under the cache directory (runlog.ts) whose file
 * survives the run for post-mortem; usage-error runs never start one.
 */

import { Command, CommanderError } from 'commander';
import type { OptionValues } from 'commander';

import { logger, shutdownLogger } from '../../logger';
import { expandArgs } from './argfile';
import { CliError, ExitCode, SilentExit, UsageError } from './errors';
import { configureOutput, error, hint } from './presenters/output';
// From codes.ts directly, not the diagnostics index: this is the usage
// validation path, which only needs the spec vocabulary. The heavy fromError
// bridge sits behind the index's lazy proxy and is only loaded when an error
// actually bridges (see cli/diagnostics.ts).
import { UnknownSpecError, entries, parseSpec } from '../../diagnostics/codes';
import { printAddHelp, printCleanHelp, printGenHelp, printRootHelp } from './presenters/help';
import { cliVersion } from './version';
import { runAdd, runCleanCache, runGen } from './commands';
import { RunDiagnostics } from './diagnostics';
import { collectOption, entryModuleOption, projectDirOption, productOption, stringList, targetOption } from './context';
import type { GlobalFlags, RunContext } from './context';

export type { RunContext } from './context';
export type { GlobalFlags } from './context';

export async function run(argv: readonly string[], context: RunContext): Promise<ExitCode> {
  // One engine sink per run: the actions register their severity rules, the
  // catch-all below bridges through it. Per-run instance, never module state.
  const sink = new RunDiagnostics();
  try {
    try {
      const tokens = expandArgs(argv, context.cwd);
      const runContext: RunContext = {
        ...context,
        get diagnostics() {
          return sink.engine;
        },
      };
      const program = createProgram(runContext, sink);
      // parseAsync: the gen handlers await the project model load.
      await program.parseAsync(tokens, { from: 'user' });
      const outcome = sink.finish();
      if (outcome !== ExitCode.SUCCESS) {
        throw new SilentExit(outcome);
      }
      runSummary(outcome);
      return outcome;
    } catch (err) {
      const outcome = report(err, sink);
      runSummary(outcome);
      return outcome;
    }
  } finally {
    // Flush whatever the run wrote (the run log in particular). Runs that
    // never started one — usage errors, --help — flush nothing.
    await shutdownLogger();
  }
}

/** One summary line for the run log: debug, so the file keeps it and the console never shows it. */
function runSummary(outcome: ExitCode): void {
  logger('cli').debug(`run exits with code ${outcome}`);
}

function createProgram(context: RunContext, sink: RunDiagnostics): Command {
  const program = createBaseProgram();
  registerProgramHooks(program);
  registerRootAction(program);
  buildGen(program, context, sink);
  buildAdd(program, context);
  buildClean(program, context);
  return program;
}

function createBaseProgram(): Command {
  return new Command()
    .name('interop-decl')
    .helpOption(false)
    .helpCommand(false)
    .showHelpAfterError(false)
    .exitOverride()
    .configureOutput({
      writeOut: (text) => process.stdout.write(text),
      writeErr: (text) => process.stderr.write(text),
      // Errors are formatted and printed by `report()`.
      outputError: () => undefined,
    })
    .version(`interop-decl ${cliVersion()}`, '-V, --version', 'Print the version')
    .option('-h, --help', 'Print help')
    .option(
      '-v, --verbose',
      'More diagnostics on stderr (repeatable)',
      (_value: string, previous: number) => previous + 1,
      0,
    )
    .option('-q, --quiet', 'Print only errors')
    .option('--dry-run', 'Print intended actions without writing');
}

function registerProgramHooks(program: Command): void {
  program.hook('preSubcommand', (_thisCommand, actionCommand) => {
    // Commander validates required options before preAction; handle help here
    // so `add --help` does not fail on the missing required --file option.
    if (readHelp(program)) {
      configureOutput(readGlobalFlags(program));
      printHelpFor(actionCommand);
      throw new SilentExit(ExitCode.SUCCESS);
    }
  });

  // Runs before every subcommand action: logging is configured first, then
  // mutually exclusive flags are rejected. Help was handled in preSubcommand.
  program.hook('preAction', (_thisCommand, _actionCommand) => {
    // Global options land on the root program no matter where they appear in
    // argv, so they are read from `program`, not from the action command.
    const flags = readGlobalFlags(program);
    configureOutput({ verbose: flags.verbose, quiet: flags.quiet });

    if (flags.verbose > 0 && flags.quiet) {
      throw new UsageError('--verbose and --quiet are mutually exclusive');
    }
  });
}

function registerRootAction(program: Command): void {
  program.argument('[command]');
  program.action((command?: string) => {
    // preSubcommand only runs for actual subcommands. Root help is handled
    // here so it remains independent of subcommand option validation.
    if (command === undefined && readHelp(program)) {
      printRootHelp();
      return;
    }
    if (command !== undefined) {
      throw new UsageError(`unknown command '${command}'`, "expected 'gen', 'add' or 'clean'");
    }
    // Bare invocation: show the help first, then the error. Both go to stderr
    // because this is the error path; `--help` still prints to stdout.
    printRootHelp('stderr');
    throw new UsageError('no command given');
  });
}

function buildGen(program: Command, context: RunContext, sink: RunDiagnostics): void {
  const gen = program.command('gen').description("Generate declarations from one module's interop configuration");
  withoutAutoHelp(gen);
  gen
    .argument('<entry-module>', 'Configuration-root module name or package name')
    .option('--project-dir <dir>', 'Project root directory (default: the current directory)')
    .option('--product <name>', 'Product configuration to use (default: default)')
    .option('--target <name>', 'Target to generate for (default: all targets)')
    .option(
      '--diagnostic <rule>',
      'Severity override: <level>=<spec>, e.g. error=interop-tags (repeatable)',
      collectOption,
      [] as string[],
    )
    .option('--warnings-as-errors', 'Promote all native warnings to errors')
    .action(async (entryModule: string, opts: OptionValues) => {
      const diagnosticRules = diagnosticRulesOf(stringList(opts.diagnostic), opts.warningsAsErrors === true);
      sink.registerRules(diagnosticRules);
      await runGen(
        {
          entryModule,
          product: productOption(opts.product),
          target: targetOption(opts.target),
          projectDir: projectDirOption(opts.projectDir),
          diagnosticRules,
        },
        context,
        readGlobalFlags(program),
      );
    });
}

function buildAdd(program: Command, context: RunContext): void {
  const add = program.command('add').description('Add files to module interop configurations');
  withoutAutoHelp(add);
  add
    .requiredOption('--file <path>', 'File to add (repeatable)', collectOption)
    .option('--generate', 'Generate declarations from the input files after updating the configuration')
    .option('--entry-module <name>', 'Module whose interop configuration receives every file')
    .option('--project-dir <dir>', 'Project root directory (default: the current directory)')
    .option('--product <name>', 'Product configuration to use (default: default)')
    .option('--target <name>', 'Target to generate for (default: all targets)')
    .action(async (opts: OptionValues) => {
      await runAdd(
        {
          files: stringList(opts.file),
          generate: opts.generate === true,
          entryModule: entryModuleOption(opts.entryModule),
          product: productOption(opts.product),
          target: targetOption(opts.target),
          projectDir: projectDirOption(opts.projectDir),
        },
        context,
        readGlobalFlags(program),
      );
    });
}

/**
 * Collect `--diagnostic` rules plus the `--warnings-as-errors` sugar into the
 * rule list. Spec validity is checked here: an unknown spec is a usage error
 * (exit 2) with the available names as the hint.
 */
function diagnosticRulesOf(rules: readonly string[], warningsAsErrors: boolean): readonly string[] {
  const collected = [...rules];
  if (warningsAsErrors) {
    collected.push('error=warnings');
  }
  for (const rule of collected) {
    const separator = rule.indexOf('=');
    if (separator <= 0) {
      throw new UsageError(`invalid --diagnostic rule '${rule}'`, 'write --diagnostic <level>=<spec>');
    }
    const level = rule.slice(0, separator);
    if (level !== 'suppress' && level !== 'info' && level !== 'warning' && level !== 'error') {
      throw new UsageError(
        `invalid diagnostic level '${level}' in '${rule}'`,
        "level must be 'suppress', 'info', 'warning' or 'error'",
      );
    }
    const spec = rule.slice(separator + 1);
    try {
      parseSpec(spec);
    } catch (err) {
      if (err instanceof UnknownSpecError) {
        throw new UsageError(
          err.message,
          `known names: ${entries()
            .map((entry) => entry.name)
            .join(', ')}`,
        );
      }
      throw err;
    }
  }
  return collected;
}

function buildClean(program: Command, context: RunContext): void {
  const clean = program.command('clean').description('Remove generated state by target');
  withoutAutoHelp(clean);
  clean.argument('[target]');
  clean.action((target?: string) => {
    if (target !== undefined) {
      throw new UsageError(`unknown target '${target}' for clean`, "'cache' is the only supported target");
    }
    throw new UsageError('missing target for clean', "expected 'cache' (interop-decl clean cache)");
  });

  const cache = clean.command('cache').description('Remove the declgen cache directory');
  withoutAutoHelp(cache);
  cache.option('--project-dir <dir>', 'Project root directory (default: the current directory)');
  cache.action(async (opts: OptionValues) => {
    await runCleanCache({ projectDir: projectDirOption(opts.projectDir) }, context, readGlobalFlags(program));
  });
}

/** Disable commander's built-in `-h` and `help` command; help is printed by us. */
function withoutAutoHelp(command: Command): void {
  command.helpOption(false);
  command.helpCommand(false);
}

function readGlobalFlags(program: Command): GlobalFlags {
  const opts = program.opts();
  const verbose = typeof opts.verbose === 'number' ? opts.verbose : 0;
  return {
    verbose,
    quiet: opts.quiet === true,
    dryRun: opts.dryRun === true,
  };
}

function readHelp(program: Command): boolean {
  return program.opts().help === true;
}

function printHelpFor(command: Command): void {
  const path = commandPath(command);
  switch (path[0]) {
    case 'gen':
      printGenHelp();
      break;
    case 'add':
      printAddHelp();
      break;
    case 'clean':
      printCleanHelp();
      break;
    default:
      printRootHelp();
      break;
  }
}

function commandPath(command: Command): string[] {
  const path: string[] = [];
  let current: Command | null = command;
  while (current !== null && current.parent !== null) {
    path.unshift(current.name());
    current = current.parent;
  }
  return path;
}

/**
 * Map a thrown value onto the documented exit code (README "Exit codes").
 *
 * Categories → codes:
 *   usage               → 2   (CommanderError / UsageError)
 *   config, internal    → 3   (ConfigError / anything unexpected)
 *   source error        → 1   (SourceError, raised by generation)
 *   source warning      → 0   (never throws; warnings stay non-fatal)
 *   help / version      → 0   (control flow, not a diagnostic)
 *   bridged errors      → 1/3 (source-domain diagnostic → 1, else 3)
 *
 * `SilentExit` is an internal signal, not a diagnostic: output was already
 * produced, so nothing more is printed.
 *
 * Everything that is not CLI-local (runner errors, project-model failures,
 * unexpected crashes) bridges through the engine sink: fromError builds the
 * diagnostics, the CliEmitter renders them on stderr, and the exit code
 * follows the native severity and domain of the bridged diagnostics. A
 * bridged error never exits 0, whatever the severity policy did to its
 * rendering.
 */
function report(err: unknown, sink: RunDiagnostics): ExitCode {
  if (err instanceof SilentExit) {
    return err.exitCode;
  }
  if (err instanceof CommanderError) {
    if (err.code === 'commander.version' || err.code === 'commander.helpDisplayed') {
      // Help/version are control flow: always 0, never a diagnostic.
      return ExitCode.SUCCESS;
    }
    error(err.message.replace(/^error:\s*/, ''));
    printCommanderHint(err.code);
    return ExitCode.USAGE;
  }
  if (err instanceof CliError) {
    // SourceError (1), UsageError (2), ConfigError (3) — each carries its own
    // documented code; the class hierarchy guarantees the priority
    // "usage > internal/config > source" because a wrong command line fails
    // before anything else can run.
    error(err.message);
    if (err.hint !== undefined) {
      hint(err.hint);
    }
    return err.exitCode;
  }
  return sink.reportAsDiagnostics(err);
}

function printCommanderHint(code: string): void {
  switch (code) {
    case 'commander.unknownCommand':
      hint("run 'interop-decl --help' for the command list");
      break;
    case 'commander.unknownOption':
      hint("run 'interop-decl --help' to list the supported options");
      break;
    case 'commander.missingArgument':
    case 'commander.optionMissingArgument':
    case 'commander.excessArguments':
      hint('run the command with --help to see its arguments');
      break;
    default:
      break;
  }
}
