# Logger facade

This directory is declgen's logging facade, modelled on the SLF4J API/binding
split: callers depend only on the facade (`logger(category)` + `ILogger`);
which backend actually receives the events is decided at the process
boundary, not at the call site.

## Scope

There are two distinct logging paths in declgen:

| Execution path                                     | Logger                                                                                                     |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Standalone CLI (`interop-decl gen/check/clean`)    | **This directory** — the facade with the log4js binding active.                                            |
| Hvigor build (`runDeclgen` from `legacy/entry.ts`) | This directory too — the facade with the hvigor binding injected via `buildConfig.getHvigorConsoleLogger`. |

When Hvigor invokes declgen programmatically during a project build, the
facade routes events to the injected hvigor logger so they integrate with
the build system's diagnostics. When declgen runs standalone, the same
facade routes to log4js (stderr, opt-in rolling files).

## Layout

```
logger/
├── index.ts                  # public surface: logger, initializeLogger, setRunLogFile, shutdownLogger, ILogger
├── types.ts                  # ILogger — pure text, four levels, zero imports
├── router.ts                 # routing core: Backend interface, per-category facades
├── backends/
│   ├── hvigor.ts             # hvigor binding (category dropped, output byte-identical)
│   └── log4js/               # log4js binding — the standalone default
│       ├── index.ts          # Backend adapter (file capability, reconfigure on set)
│       ├── configuration.ts  # appenders, categories, env-level resolution (plain data), run-log builder
│       └── lifecycle.ts      # lazy configure, reset, shutdown flush
└── README.md
```

Reserved extension point: `backends/ipc.ts` — a binding that forwards log
events over the worker IPC channel, for when worker-side operational logging
needs to reach the parent process (whose stdio the workers do not own).

## Usage

```ts
import { logger } from '../logger';

const log = logger('static.taskManager');
log.info('Available workers: 3');
log.debug(`Dispatch task ${task.id}`);
```

Categories mirror the `src/` layout (`cli`, `runner`, `static`, `dynamic`);
dotted children (`static.taskManager`) inherit from their parent. In hvigor
mode the category is dropped by the backend — the hvigor logger has none.

## Bindings

### log4js (default)

Diagnostics on stderr (`[LEVEL] category - message`), so stdout stays
reserved for results (the CLI output contract). Rolling file logging is
opt-in via `DECLGEN_LOG_FILE` (daily rotation, 7 backups, plus an errors-only
file); without it nothing is written to disk. Level via `DECLGEN_LOG_LEVEL`
or `LOG_LEVEL` (default `info`).

The backend also implements the facade's `setRunLogFile(file)` capability
(the CLI's per-run log, see `src/cli/runlog.ts`): one plain file per run at
debug level on every category, with the stderr appender keeping its level
through a `logLevelFilter` wrapper — the console output is unchanged. The
capability is idempotent: each call re-derives the console level from the
environment (not from the already file-enabled configuration, whose
category levels are lowered to debug) and points the file at the new run.

### hvigor

Created from the `LoggerGetter` injected by `entry.ts`. Text levels map
1:1 (`info`→`printInfo`, …); `error(text)` is wrapped as described above.
Output is byte-for-byte identical to the pre-facade tool.

## Related

- `src/cli/logger.ts` — the CLI **presentation** layer (colours, prefixes,
  `--verbose`/`--quiet`). Unrelated to this facade.
- `src/engines/dynamic/logger/` — the dynamic side's own `ILogger`/`Logger` pair,
  unified separately.
- The diagnostic engine (planned) will live in `src/diagnostics/`, a sibling
  of this directory, with its own emitters.
