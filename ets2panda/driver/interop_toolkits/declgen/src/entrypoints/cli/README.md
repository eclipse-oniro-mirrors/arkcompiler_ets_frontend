# Command line interface

`interop-decl` is the standalone command line front end for generating interop
declarations between ArkTS-Dyn and ArkTS-Sta. It does not serve Hvigor: the
build integration calls the programmatic entry point instead.

## Synopsis

```
interop-decl <command> [arguments]

Commands:
  gen         Generate declarations from one module's interop configuration.
  add         Add files to module interop configurations.
  clean       Remove generated state identified by an explicit target.
```

Running `interop-decl` without a command prints this help on stderr, followed
by `error: no command given`, and exits with `2`.

## Grammar

```
interop-decl          ::= <argument>... | <global-option>
<argument>            ::= <command> | <global-option> | <command-option> | "@"<argfile>
<command>             ::= "gen" | "add" | "clean"
<global-option>       ::= "-h" | "--help" | "-V" | "--version"
                        | "-v" | "--verbose" | "-q" | "--quiet" | "--dry-run"

gen                   ::= "gen" <entry-module> [<gen-option>...]
<gen-option>          ::= "--project-dir" <dir>
                        | "--product" <name>
                        | "--target" <name>
                        | "--diagnostic" <rule>
                        | "--warnings-as-errors"

add                   ::= "add" <add-option>...
<add-option>          ::= "--file" <path>
                        | "--generate"
                        | "--entry-module" <name>
                        | "--project-dir" <dir>
                        | "--product" <name>
                        | "--target" <name>

clean                 ::= "clean" "cache" ["--project-dir" <dir>]
```

`@<argfile>` is expanded before parsing, so it may appear anywhere on the
command line — including in place of the command itself; see
[Argument files](#argument-files-file).

Option parsing follows POSIX/GNU conventions:

- Global options may appear anywhere on the command line.
- Options of a command must follow that command, as usual for subcommand-based
  CLIs (`gen entry --product release`, not `gen --product release entry`).
- `--` terminates option parsing. Every argument after it is positional.
- `--flag=value` and `--flag value` are equivalent for options taking a value.
- Unknown options are a usage error (exit `2`), never silently ignored.

## Global options

| Option            | Value | Default | Description                                                       |
| ----------------- | ----- | ------- | ----------------------------------------------------------------- |
| `-h`, `--help`    | —     | —       | Print usage. `interop-decl <command> --help` prints command help. |
| `-V`, `--version` | —     | —       | Print the version as a single line to stdout.                     |
| `-v`, `--verbose` | —     | off     | Emit diagnostic logs to stderr. Repeatable (`-vv`) for more.      |
| `-q`, `--quiet`   | —     | off     | Suppress everything except errors.                                |
| `--dry-run`       | —     | off     | Print intended actions without touching the file system.          |

`-v` and `-q` are mutually exclusive. `--dry-run` applies to `gen`, `add` and
`clean`: it prints the intended actions without updating interop configuration,
generating declarations or removing cached state.

`@<argfile>` is not an option but an argument form available to every command;
it may carry global options, the command name, or command options. See
[Argument files](#argument-files-file).

## Argument files (`@file`)

When the command line is too long for the shell, or too large to maintain
inline, put the arguments in a file and reference it with `@<argfile>`. This is
the same convention as `javac @argfile` and `gcc @file`: the file contains
**command-line arguments**, not a separate input list format. Argument files
are a global feature: they work for `gen`, `add` and `clean`, and expansion
happens before parsing, so the file may even contain the command name.

```bash
# the whole command line, including the command name, lives in the file
interop-decl @build/declgen.args
```

```text
# build/declgen.args
gen entry
--product release
```

Format rules:

- The contents are inserted at the position of `@<argfile>`, exactly as if they
  had been typed on the command line. Any command or option may appear in the
  file.
- Tokens are separated by spaces, tabs or newlines, so one argument per line and
  several arguments per line are both valid.
- A `#` that starts a token begins a comment running to the end of the line.
- `'...'` and `"..."` group a token; inside double quotes `\"` and `\\` are
  escapes. No shell is involved, so quoting behaves identically on every
  platform and every shell.
- UTF-8, LF or CRLF line endings; a leading byte order mark is ignored.
- Paths inside an argument file are resolved against the current working
  directory, exactly as if they had been typed. The file is a textual include,
  not a manifest with its own base directory.
- `@` files may be nested; nesting is limited to 16 levels and a cycle is a
  usage error (exit `2`).
- Inline arguments and one or more `@` files may be mixed; expansion happens in
  command-line order.
- A path whose first character is literally `@` must be written as `./@name`,
  because a leading `@` always means "expand this file".
- An argument file is not command-agnostic: it is expanded into the argument
  list of the invoked command, so an option the command does not accept is
  still a usage error. Share common parts with a nested `@base.args` instead of
  reusing a `gen` file for `clean`.
- Reading arguments from standard input (`@-`) is not supported.

## `gen`

Selects exactly one configuration-root module. The entry is a required
positional argument; the command never infers a root from the current directory
and never means "all modules". The root selects which interop configurations to
read; it is not implicitly a source-code generation entry.

```
interop-decl gen <entry-module> [options]
```

| Option                 | Value | Default   | Description                                                              |
| ---------------------- | ----- | --------- | ------------------------------------------------------------------------ |
| `<entry-module>`       | name  | —         | Configuration-root module name or package name. Required, exactly one.   |
| `--project-dir <dir>`  | dir   | cwd       | Project root directory for the run.                                      |
| `--product <name>`     | name  | `default` | Product configuration to use.                                            |
| `--target <name>`      | name  | all       | Target to generate for.                                                  |
| `--diagnostic <rule>`  | rule  | —         | Severity override `<level>=<spec>`; repeatable, last wins.               |
| `--warnings-as-errors` | —     | off       | Promote all native warnings to errors (= `--diagnostic error=warnings`). |

The entry name resolves first against in-project module names (project
build-profile `modules[].name`), then against package names, including
installed packages. An unknown or ambiguous name is a configuration error.
The supplied name is used only as the configuration root. The plan instead
echoes the source entry modules and files obtained from configuration: a `dependency.package`
selection produces a package-name entry, while an explicit file selection
produces an absolute file entry.

`gen` consumes configuration but does not manage it. It reads the optional
project-root configuration, the selected module's configuration, and the
configurations of that module's direct and transitive dependencies. It never
adds files or rewrites interop-config. Use [`add`](#add) for configuration
changes. Output locations follow the generation model rather than command-line
output options. The cache is the project's `build/.declgen`; generation is
incremental.

### Shared project and selection validation

Both `gen` and `add` accept `--project-dir`, `--product` and `--target`, and
load the full project model after resolving the project root. Relative input
paths and `--project-dir` itself are resolved against the invocation's current
directory. The product defaults to `default`; without `--target`, all targets
are selected.

Validation proceeds in this order:

1. usage (exit `2`)
2. project root (exit `3`)
3. model load: a project that cannot be assembled is a configuration error —
   every finding renders on stderr as its own diagnostic, message-first
   (`error [12003002]: <message>. At <file>`, plus a `hint:` line; a location
   the message already quotes — the manifest loaders' `Cannot find '<path>'`
   family — is not appended again), and the run stops (exit `3`)
4. fact checks against the model (exit `3`, each with a hint listing what the
   project actually declares): `--target` must name a target of an in-project
   module; `--product` must name a declared product; `gen` additionally
   resolves its required entry-module argument, and `add` resolves
   `--entry-module` when present
5. for `gen`, and for `add --generate`, SDK selection (exit `3`): the
   effective product is narrowed to its `runtimeOS` and compile SDK version
   (`compileSdkVersion`, falling back to `compatibleSdkVersion`, or the
   app-section legacy position when no products are declared), and that
   selects the SDK on disk. A product without any SDK version, an unknown
   `runtimeOS`, an SDK directory configured nowhere, or an SDK without the
   arkts-sta layout (`ets/static`, `ets/dynamic`) is a configuration error —
   one `invalid-project-model` diagnostic per finding, in `--dry-run` as
   well. Plain `add` does not select an SDK
6. for `gen`, interop-config resolution: the optional project configuration and
   every existing module configuration in the selected dependency scope are
   read and validated, configured files are checked, and the resulting package
   and file selections become the generation entries (exit `3` on failure)
7. the requested configuration update, generation plan, or current
   not-implemented gate

Whether a target participates in a product, and any further narrowing of the
model to a target view, is view selection (a later round) — the fact checks
are name existence only. The product-to-SDK narrowing above is the part of
view selection the run already needs: the SDK the plan names is the one
generation will use.

The generation plan shows the selected SDK's ets component root(s): `sdk:` for
the OpenHarmony/HarmonyOS part, plus `sdk hms:` for a HarmonyOS product's HMS
part.

The `--diagnostic` severity rules govern **rendering**: a demoted error prints
as `info` (with a `(was error)` note), a suppressed one prints nothing. They
never un-fail a run — a model-load failure keeps exit `3` however its findings
render, because the run cannot proceed without a model.

The cache directory is fixed by the project layout —
`<project root>/build/.declgen` — and cannot be moved: no option and no
environment variable overrides it. `clean cache` removes it.

A real `gen` saves the effective plan and runs declaration generation.
`--dry-run` prints the plan and exits `0` without writing the plan, compiler
configuration, cache or declarations.

## `add`

Adds one or more existing files to module interop configurations. By default,
each file is added to the configuration of the module or installed package that
owns it. `--entry-module` instead selects one destination for every input.

```
interop-decl add --file <path> [--file <path>...] [options]
```

| Option                  | Value | Default    | Description                                                              |
| ----------------------- | ----- | ---------- | ------------------------------------------------------------------------ |
| `--file <path>`         | path  | —          | File to add. Required and repeatable; one path per occurrence.           |
| `--generate`            | —     | off        | Generate declarations from the input files after updating configuration. |
| `--entry-module <name>` | name  | file owner | Select the configuration destination, not a generation entry.            |
| `--project-dir <dir>`   | dir   | cwd        | Project root directory for the run.                                      |
| `--product <name>`      | name  | `default`  | Product configuration to validate and pass to generation.                |
| `--target <name>`       | name  | all        | Target to validate and pass to generation.                               |

Each input path is resolved against the current directory, must name an
existing regular file, and must belong to an in-project module or an installed
dependency. Repeated paths are deduplicated, and adding an already configured
file is idempotent.

Without `--entry-module`, files are grouped by owner. Each group is appended to
that owner's `interopEntries.static` or `interopEntries.dynamic` in `<owner>/interop-config.json5`; no
consuming entry is inferred for the configuration update. This also applies to
installed packages, so adding a file under `oh_modules` updates that package's
own configuration.

With `--entry-module`, the value resolves first against in-project module names
and then package names, using the same vocabulary as `gen`. The selected
module's own files are recorded in `interopEntries.static` or `interopEntries.dynamic`; files owned by every
other module or package are recorded in
`interopEntries.dependency.source[ownerPackageName]` under `static` or `dynamic`. Every non-owner package must be
in the selected module's transitive dependency scope. An unknown module,
ambiguous module name, or package outside that scope is a configuration error,
and no configuration is written. `add` never creates a dependency declaration.

Stored paths are relative to their owning module or package root and use `/`
separators. If no module configuration exists, `add` creates
`<module>/interop-config.json5` without a version field.

Before writing, the command validates every input and reads and validates every
affected module configuration. Existing file selections are preserved before
new files are appended. An existing `dependency.package` selection is preserved rather than
narrowed to a file list; an explicit `[]` is appended to directly. All updated
documents are computed before the first write, so a validation failure in one
module leaves every module unchanged. Each configuration is then written to a
temporary file and atomically renamed. A multi-configuration commit is not
transactional: an I/O failure during a later write does not roll back earlier
writes.

`--dry-run` performs validation and prints every affected module and
configuration path without writing configuration. With `--generate`, the
generation flow uses the resolved absolute input paths directly as entry files
and prints one `entry:` line per deduplicated input. `--entry-module` affects
only the configuration destination, dependency classification and dependency
scope validation; it never selects a generation entry. No consuming entry
module is inferred for generation. Generation otherwise uses the same flow as
`gen`. A real `add --generate` commits the configuration before generating;
dry-run writes nothing and prints both plans.

### Interop configuration format

Configuration files use JSON5. `interopEntries` is optional. Unknown fields
(including `version` and `interopEntries.source`) do not select files.
Use separate lists for static and dynamic files, including those in dependencies:

```json5
{
  interopEntries: {
    static: ['src/main/ets/Index.ats'],
    dynamic: ['src/main/ets/Runtime.ts'],
    dependency: {
      package: ['@pkg/shared'],
      source: {
        '@pkg/utils': { static: ['src/Utils.ats'], dynamic: ['src/Utils.ts'] },
      },
    },
  },
}
```

The optional `<project root>/interop-config.json5` is a project-level document;
it supplies `interopBuildOption` values such as `stripInteropMapping`, but does
not select source entries. For `gen`, the selected module is the configuration
root: its own module configuration and every existing configuration owned by a
direct or transitive dependency are read. Selections for the same package are
merged, `dependency.package` selects whole packages, and explicit file arrays
select individual files. Configurations outside that dependency scope are not
read. Plain `add` still reads and writes only the module configurations affected
by the update; `add --generate` uses its input files directly and does not infer
a configuration root.

File lists contain paths relative to their owning package root. Empty arrays
select nothing. Whole-package selections take precedence over individual files.
`.ats` files are static; `.ts` and `.js` files are dynamic. For `.ets` files,
`add` checks the leading `'use static'` directive. Wildcards are not supported.

## Preconditions

- **Every command** (`gen`, `add`, `clean cache`) needs an ArkTS project root:
  the current directory by default, or the directory named by `--project-dir`.
  The root must contain the project's `build-profile.json5`. There is no
  upward search.
- **`gen` and `add` additionally model the project**: `AppScope/app.json5`,
  the project-level `build-profile.json5`, and every declared module's
  manifest triplet (`oh-package.json5`, module-level `build-profile.json5`,
  `src/main/module.json5`) must load, package names must be unique, and every
  declared dependency must be installed (`oh_modules`). Violations are
  configuration errors (exit `3`): each problem renders as one diagnostic
  (`invalid-project-model`) that points at the file it is about. `clean cache`
  does not load the model.
- **`gen` and `add --generate` additionally select the effective product's
  SDK**: the product must declare its SDK inputs (`runtimeOS` and
  `compileSdkVersion`/`compatibleSdkVersion` in `products[]`, or the
  app-section legacy position), and the SDK directory must be discoverable:
  `sdk.dir` in the project's `local.properties` or `OHOS_BASE_SDK_HOME` for
  an OpenHarmony product; `DEVECO_SDK_HOME` for a HarmonyOS product. The
  selected ets component must provide the arkts-sta layout (`ets/static`,
  `ets/dynamic`). Violations are configuration errors (exit `3`,
  `invalid-project-model`).

Violations are configuration errors (exit `3`), reported before any file is
written.

## `clean`

Removes generated state identified by an explicit target. The first version
supports exactly one target.

```
interop-decl clean cache [options]
```

| Option                | Value | Default | Description                         |
| --------------------- | ----- | ------- | ----------------------------------- |
| `--project-dir <dir>` | dir   | cwd     | Project root directory for the run. |

| Target  | Description                         |
| ------- | ----------------------------------- |
| `cache` | Remove the declgen cache directory. |

- The cache directory is the project's `build/.declgen`.
- Removal takes the run logs under it along (`build/.declgen/.logs`, see
  [Run log](#run-log)). A real clean-cache run does not create a new run log
  whose destination would immediately be removed.
- Removal is idempotent: a missing cache directory is success (exit `0`).
- `--dry-run` prints the directory that would be removed and exits `0`.
- Any other target is a usage error (exit `2`); `clean outputs` and
  `clean all` are deferred.

## Output contract

- **stdout carries results, stderr carries diagnostics.** Progress, warnings and
  errors never go to stdout.
- Human-readable summary lines are printed to stdout, detailed diagnostics to
  stderr. There is no structured output format in the current version: a
  `--json` output mode is deferred to a later version and is not part of this
  design.
- Colors are used only when the target stream is a TTY. `NO_COLOR` and
  `CLICOLOR_FORCE` are honoured.
- A real command run may show one transient spinner on stderr while its handler
  is executing. It is enabled only for an interactive TTY with `TERM` other
  than `dumb`, and is disabled by `--quiet` and `--verbose`. Every `--dry-run`
  skips spinner construction entirely. Non-TTY runs emit no progress lines.
- The command persists a success/failure line with elapsed time when the
  command finishes. Renderer failures never change the command result,
  diagnostics or exit code. `add --generate` uses the same single spinner for
  configuration and generation.

## Run log

Every command action (`gen`, `add`, `clean cache`) writes a run log under the
cache directory once the project root is resolved:

```
<project root>/build/.declgen/.logs/interop-decl-YYYYMMDD-HHmmss-<pid>.log
```

One file per run, local time in the name, the newest five kept (older ones
removed best-effort when a new run starts). The file records everything the
logger facade produces at **debug level** — what the console filters out;
the `Effective product` narrowing and the closing `run exits with code` line
make a run readable long after the console is gone. The console output is
unchanged: `-v`/`-q` and the logger's level overrides keep governing it.

- Usage errors and `--help` never write a run log: they end before a project
  root — and with it a cache directory — is resolved.
- A run that fails after the root resolves keeps its log; its summary line
  names the exit code it failed with.
- A disk that cannot hold the file (no permission, the path is not a
  directory) degrades to one warning on stderr — a run never fails over
  logging.
- `clean cache` removes the cache directory and with it existing logs; a real
  clean-cache run does not create a new run log during that command.
- `DECLGEN_LOG_FILE` (the manual opt-in, see `src/logger`) keeps working and
  is additive to the run log.

## Cross-platform behaviour

DevEco runs on Windows, macOS and Linux, so the command line must behave
identically on all three:

- Paths are accepted in native form (`build\decls` on Windows, `build/decls`
  elsewhere). No `:`-joined or `,`-joined path lists are used anywhere, because
  `:` is the Windows drive separator and is legal in POSIX file names.
- Option names are case-sensitive on every platform; they are never normalised
  to the host file system's case rules.
- `--` terminates option parsing, and `--flag=value` works for long options.
- Output paths are printed relative to the current directory when possible, so
  logs are comparable across platforms.
- Exit codes and option semantics are identical on all platforms; only path
  rendering differs.
- No shell-specific features (globs expanded by the shell, `$(...)`, `~`) are
  required — the tool does its own path resolution.
- Argument files are UTF-8 and accept both LF and CRLF with an optional BOM,
  so a file generated on any platform is readable on any other.
- Argument file quoting is defined by the tool, not by the host shell, so the
  same `@file` produces the same arguments under `sh`, `cmd.exe` and
  PowerShell.

## Exit codes

The exit code is derived from **what failed**, not from which command ran.
Diagnostics fall into categories; the category (together with the severity,
for source diagnostics) decides the code.

| Category       | Severity | Exit code | Meaning                                                                                                                                                         |
| -------------- | -------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| usage          | error    | `2`       | The command line itself is wrong: unknown option, bad value, conflicting arguments. Nothing ran.                                                                |
| config         | error    | `3`       | The project configuration or environment is wrong: not a project root, a project model that cannot be assembled, an unknown `--target`/`--product`/module name. |
| internal       | error    | `3`       | A tool bug or unexpected environment failure (I/O errors outside the configuration checks).                                                                     |
| source         | error    | `1`       | The **inputs** are wrong: an `.ets`/`.ts` source could not be parsed or generated (static or dynamic generation). This is the _normal failure_ of the tool.     |
| source         | warning  | `0`       | Source-level warnings do not fail the run by default.                                                                                                           |
| help / version | —        | `0`       | Not a diagnostic at all: `--help` and `--version` are control flow and exit successfully.                                                                       |

Design rules:

- **Source errors exit `1`.** A source file that cannot be compiled into a
  declaration is the tool doing its job on bad input, not a crash (exit `3`)
  and not a CLI mistake (exit `2`). Scripts can treat `1` as "fix your sources"
  and `2`/`3` as "fix your invocation/environment".
- **Warnings do not fail the run.** With only source warnings the exit code is
  `0`, matching the "0 = success" contract above. `--warnings-as-errors`
  (and the general `--diagnostic error=<spec>`) promotes them; the default
  stays `0`.
- **A thrown error never exits `0`.** Everything that is not CLI-local (runner
  errors, project-model failures, unexpected crashes) bridges through the
  diagnostic engine: the exit code follows the **native** severity and domain
  of the bridged diagnostics — a source-domain error still means `1`
  ("fix your inputs"), a tool/config-domain one means `3`. Severity rules
  (`--diagnostic`) change how failures render, never whether the run failed.
- **Usage outranks everything.** If the command line is wrong, nothing ran, so
  no other category can apply. Priority when several failures coexist:
  usage (`2`) > internal/config (`3`) > source (`1`) > success (`0`).
- **`--help` / `--version` stay outside the diagnostic system.** They are
  answered before any validation and always exit `0`; they never carry a
  diagnostic category.

The code is stable across platforms and versions; scripts may rely on the
distinction between `1`, `2` and `3`.

## Examples

```bash
# Add one file to its owning module's configuration
interop-decl add --file entry/src/main/ets/a.ats

# Add several files and then generate declarations from those files
interop-decl add --file entry/src/main/ets/a.ats \
  --file entry/src/main/ets/b.ts --generate

# Add own and dependency files to an explicitly selected module's configuration
interop-decl add --file entry/src/main/ets/a.ats \
  --file library/src/main/ets/b.ats --entry-module entry

# Generate from one module's interop configuration
interop-decl gen entry

# Generate using a package name and a non-default product
interop-decl gen com.example.entry --product release

# Select one target only
interop-decl gen entry --target phone

# Run from elsewhere
interop-decl gen entry --project-dir ../my-app

# Inspect generation without changing anything
interop-decl gen entry --dry-run

# Read the whole command line from a file
interop-decl @build/declgen.args

# Remove the cache used by the previous runs
interop-decl clean cache --dry-run
```

Examples use POSIX shell syntax. On Windows the arguments are the same; only
native path separators differ:

```bat
interop-decl add --file entry\src\main\ets\a.ats
interop-decl gen entry --product release
```

## Environment variables

| Variable             | Effect                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------- |
| `NO_COLOR`           | Disable colors.                                                                                   |
| `OHOS_BASE_SDK_HOME` | OpenHarmony SDK root used by `gen`/`add --generate` when `local.properties` names no `sdk.dir`.   |
| `DEVECO_SDK_HOME`    | DevEco SDK home a HarmonyOS product selects its SDK from (no `local.properties` spelling for it). |

## Source layout

The `src/cli/` directory is self-contained; the rest of the package only sees
what `index.ts` exports.

| File                       | Responsibility                                                                                                                                                                                                                                                          |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main.ts`                  | Binary entry point (`interop-decl` → `lib/cli/main.js`). Resolves the working directory (`INIT_CWD` wins over `process.cwd()`), awaits the async `run()` and sets `process.exitCode` from the settled promise.                                                          |
| `run.ts`                   | Builds the commander command tree, handles help before required-option validation, configures logging and `-v`/`-q` exclusivity, dispatches to handlers through `parseAsync`, and maps thrown errors onto exit codes in `report()`.                                     |
| `index.ts`                 | Public surface of the directory: exports `run` and `RunContext`.                                                                                                                                                                                                        |
| `argfile.ts`               | `@<argfile>` expansion before parsing: tokenizing, quoting, comments, nesting limit and cycle detection.                                                                                                                                                                |
| `errors.ts`                | The exit-code categories from [Exit codes](#exit-codes): the `ExitCode` enum (`SUCCESS`/`SOURCE`/`USAGE`/`CONFIG`), the `CliError` hierarchy (`UsageError`, `ConfigError`, `SourceError`) and the internal `SilentExit` signal.                                         |
| `output.ts`                | Output contract helpers: results to stdout, diagnostics to stderr, verbosity levels, colour handling (`NO_COLOR`, `CLICOLOR_FORCE`).                                                                                                                                    |
| `presenters/progress.ts`   | CLI-only adapter for the shared spinner: TTY/flag policy, stderr rendering, stdout/stderr redirection, and best-effort cleanup that cannot alter command outcomes.                                                                                                      |
| `help.ts`                  | The four handwritten help pages (root, `gen`, `add`, `clean`) and the exit-code summary they share.                                                                                                                                                                     |
| `version.ts`               | Reads the version from `package.json` (cached in-process) for `-V`/`--version`.                                                                                                                                                                                         |
| `paths.ts`                 | Path primitives: project-root detection, `.d.ets` naming, comparison keys, display paths.                                                                                                                                                                               |
| `context.ts`               | `RunContext` (cwd only) and `GlobalFlags`, option-value helpers (raw `--product`/`--target` values, `''` = unspecified) and the project preconditions (`requireProjectRoot`).                                                                                           |
| `cache.ts`                 | Cache location resolution: `<project root>/build/.declgen`.                                                                                                                                                                                                             |
| `diagnostics.ts`           | The CLI's consumer of the diagnostic engine (`RunDiagnostics`): bridges every non-CLI-local error through fromError → engine → drain → CliEmitter (stderr) → exit code. Registered `--diagnostic` rules build the severity policy; rendering only, never the exit code. |
| `commands/gen.ts`          | Handler for `gen <entry-module>`: model loading, product/target validation, configuration-root resolution, project and reachable dependency interop-config resolution, SDK selection and the resolved generation plan.                                                  |
| `commands/add.ts`          | Handler for `add`: input ownership, per-owner configuration grouping or explicit `--entry-module` selection, dependency-scope validation, idempotent updates, atomic writes, and optional file-based generation through the shared generation flow.       |
| `commands/clean.ts`        | Handler for `clean cache`.                                                                                                                                                                                                                                              |
| `commands/index.ts`        | Unified exports for the `add`, `gen` and `clean` command handlers and their option types.                                                                                                                                                                               |
| `commands/withRunLog.ts`   | Higher-order command wrapper: validates the project root, starts the run log and passes the resolved root to the command handler.                                                                                                                                       |
| `commands/withProgress.ts` | Higher-order command wrapper: bypasses progress for every dry-run and otherwise owns one spinner around the complete command, including `add --generate`, with `try/finally` cleanup.                                                                                   |
| `runlog.ts`                | The per-run log file under the cache directory: one `interop-decl-<time>-<pid>.log` per command action at debug level, newest five kept, degraded to one warning when the disk refuses. `withRunLog` starts it; `run()` always flushes.                                 |
| `README.md`                | This file: the specification of the command-line behaviour.                                                                                                                                                                                                             |
| `IMPLEMENTATION.local.md`  | Implementation notes (Chinese): how the specification is realized, the call chain, and the verification log.                                                                                                                                                            |

Dependencies run strictly downward: `run` → command handlers (`commands/gen`, `commands/add`,
`commands/clean`) → caching (`cache`) → shared primitives
(`paths`, `context`, `output`, `errors`), with `argfile`, `help`,
`version` and `diagnostics` feeding `run` directly. `gen` and `add` reach
into the project model layer (`src/project/loadProjectMetadata`) — a one-way
dependency: the model layer knows nothing about the CLI — and `gen` lazily
reaches into the SDK selection layer (`src/project/sdk/`). `add` delegates
to the same generation flow as `gen` only for its optional `--generate` phase,
passing the input files rather than `gen`'s configuration-derived source entries. Two invariants hold across
the directory: `main.ts` is the only file that touches `process.exitCode`, and
`report()` in `run.ts` is the only error-to-exit-code mapping — command
handlers signal failures by throwing the `errors.ts` classes; everything else
(model-load errors, runner errors, unexpected crashes) propagates to
`report()`, which bridges it through `RunDiagnostics`.

## Open questions

1. ~~An unknown entry-module name in `gen`: error (exit `2`), warning, or
   ignore?~~ Resolved: it is a configuration error (exit `3`) with a hint
   listing what the project contains — the name selects against project
   facts, not against the command-line grammar.
2. Should `@<argfile>` gain an option to resolve its paths relative to the
   argument file instead of the current directory, for relocatable files?

## Deferred to a later version

- `check` — verify that the configured generated outputs are consistent with
  the sources. Read-only, with `diff`/`grep` exit codes (`0` consistent, `1`
  stale — the same "source problem" semantics as `gen`, `2` usage, `3`
  configuration or I/O).
- `--json` structured output, including a stable schema for machine consumers.
  The first version only provides human-readable output; stdout/stderr are
  already separated so that adding JSON later stays backward compatible.
- Path wildcard matching (`src/**/*.ats`) and negative patterns. Use
  `dependency.package` to select an entire dependency.
- `-p`/`--project` (explicit TS project config selection).
- The optional transformation flags `--interop-types` and
  `--remove-reserved-keyword-identifier`, and output verification control
  `--no-verify-outputs`.
- `clean outputs` and `clean all`. The first version only removes the cache;
  the cache-to-output mapping needed to target individual outputs is recorded
  from the start.
