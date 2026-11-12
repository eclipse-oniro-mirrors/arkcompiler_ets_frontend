# Declgen

Declgen generates interoperability declaration files for static and dynamic
ArkTS sources. It resolves configured interop entries, builds a cross-language
dependency graph, and emits declarations for each language closure.

Declgen is part of the interop toolkits. It provides a CLI and a legacy
programmatic entry point invoked by Hvigor during a project build.

## Entry Points

### Hvigor (legacy)

Hvigor calls the programmatic entry point with its build configuration:

```ts
import { runDeclgen } from 'declgen';

await runDeclgen(buildConfig);
```

`runDeclgen` initializes the build configuration and logger, stores a
`buildConfig.json` snapshot in `cachePath`, then runs the frozen runner in
`legacy/runner/`. The package default entry and its `BuildConfig` type are
published as `dist/entry.js` and `dist/entry.d.ts`. This hvigor entry point
and the legacy pipeline are frozen and will be removed in the next major
version.

Hvigor uses subsystem `114`. The legacy runner reports recognized pipeline
errors as individual `LogData` blocks, then rejects with `Error('Declgen error')`.
Unrecognized pipeline failures reject without an extra log block. Setup and
snapshot errors propagate unchanged. The CLI diagnostic policy does not apply.

### CLI

The `interop-decl` executable is published as `lib/main.js`. It uses the
workflows and abilities under `src/`, not the frozen
runner in `legacy/runner/`.

```sh
# Generate from a configuration-root module.
interop-decl gen entry --project-dir /path/to/project

# Select one product/target and override diagnostic severities.
interop-decl gen entry --product default --target default \
  --diagnostic error=interop-tags --warnings-as-errors

# Add files to interop configurations, then generate from those input files.
interop-decl add --file src/main/ets/Foo.ets --generate

# Preview without writing configuration, generation snapshots or declarations (run logs may be created).
interop-decl gen entry --dry-run
```

`gen` does not modify interop configuration. `add --generate` updates the
configuration before generating. Test targets are excluded when targets are
expanded automatically; explicitly passing `--target` selects exactly that
target. Global flags also include `--verbose`, `--quiet`, and `@<argfile>`.

`clean cache` removes the project's `build/.declgen` cache, including its
run logs. It is idempotent and leaves generated declarations and other build
outputs untouched. `--dry-run` prints the target directory without deleting
anything.

## CLI Generation Architecture

See the [ability guide](src/abilities/README.md) for public APIs, dependencies,
and which operations read or modify project state.

`src/workflows/generate/` uses `src/abilities/project/` for project discovery,
selection and SDK resolution, and calls
`src/abilities/entry-resolution/` to resolve configured entries before creating
a `GenerationPlan`. The same ability selects target-owned sources from project
metadata. `src/abilities/declaration-planning/` assigns shared files only after
dependency resolution, not during entry selection. `add --generate` commits
configuration before reusing the generation workflow with explicit files.
`src/composition/` wires the runner and session factory. The runner acquires
the project lock through `src/abilities/cache-management/` and atomically saves the request to
`<project>/build/.declgen/<product>/generation-plan.json` before execution.
The CLI runner in `src/workflows/generate/` executes these stages:

| Stage                        | Purpose                                                                      |
| ---------------------------- | ---------------------------------------------------------------------------- |
| `resolve-entries`            | Selects target-owned static and dynamic entry files from project metadata.   |
| `prepare`                    | Writes isolated `arktsconfig.json` and `tsconfig.json` for every target.     |
| `resolve-dependency-closure` | Resolves static Panda and dynamic TypeScript dependencies without SDK files. |
| `deduplicate-closures`       | Assigns each file to its first target, with `default` first.                 |
| `generate-declarations`      | Runs static then dynamic declaration generation within each target.          |

```text
Project discovery / SDK selection / configured entries
                       │
                       ▼
                GenerationPlan
                       │
                       ▼
               resolve entries
                       ▼
           build then write configs
                       ▼
        resolve dependency closures
                       ▼
         deduplicate target closures
                       ▼
       DeclarationPlan (expected outputs)
                       ▼
       static → dynamic generation per target
```

The last stage computes a read-only `DeclarationPlan` from module sources and
deduplicated closures. CLI requests are partial scopes. Expected outputs include
unchanged files, not just incremental writes. Neither plan proves generation succeeded.

Each generation worker calls `src/abilities/declaration-generation/` with the
selected artifacts, project metadata, SDK and target layout. Its adapters own
engine-specific configuration and calls. The static adapter loads bindings only
for static inputs. The dynamic adapter reports a write and content hash only
after saving the emitted bytes. Results distinguish `written`, `reused` and
`unknown`; static completion alone does not establish per-file writes. These
results are internal and are not a persisted freshness report.

Generation and `clean cache` acquire `build/.declgen.lock` exclusively because
products share `interop-gen`. Generation holds the lock through worker shutdown.
Cache cleanup never removes declarations. Engine-specific incremental algorithms
stay inside the engines. After abnormal termination, verify that the recorded
PID no longer owns an active run before removing a stale lock.

The legacy pipeline and its sentinel validation remain under `legacy/`; they
are not part of this CLI flow.

### Workers and IPC

Each runner invocation owns a `GenerationSession` and closes it in `finally`.
Nonempty entries prewarm dependency workers during configuration preparation.
Generation workers start only for planned artifacts. Small workloads use one worker for ordered execution;
large multi-target workloads use bounded parallelism (normally at 64 input
files). Static generation precedes dynamic generation within a target.
`DECLGEN_FORCE_PARALLEL=1` and `DECLGEN_FORCE_SERIAL=1` override scheduling for
debugging.

`WorkerPool` owns a shared message protocol for task requests/results, logger
events, and diagnostic events. Logger calls retain their existing facade and
are written by the main thread. `DiagnosticEngine` reports and checkpoint
rollbacks are replayed in the main thread before a task completes. The CLI
applies severity policy, deduplication, sorting, and rendering centrally.
Raw TypeScript compiler diagnostics currently remain internal and are not
reported through this channel.

## Output and Cache Layout

Generated declarations are written per module under
`<project>/interop-gen/<package>/`. The CLI cache is separate:

```text
<project>/build/.declgen/
├── .logs/                         # Per-command run logs
└── <product>/
    ├── generation-plan.json
    └── <target>/
        ├── arktsconfig.json
        ├── tsconfig.json
        ├── depAnalyzer/
        ├── staticDeclgen/
        └── dynamicDeclgen/cache/  # Dynamic incremental cache
```

## Dependencies

Declgen uses:

- `@interop-toolkits/common` for file indexing, ArkTS configuration generation,
  interop configuration parsing, diagnostics, and pipeline infrastructure.
- `dependency-resolver` to combine static and dynamic source dependencies.
- `@es2panda/bindings` for the static declaration generator.
- OpenHarmony TypeScript for dynamic declaration generation.

## Building and Testing

The package requires Node.js 18 or later and the local bindings package used by
the static generator.

```sh
npm install
npm run build
npm test
npm run lint
npm run format:check
```

The build first compiles `src/` into `lib/`, including declarations and the
single copy of both engines. It then compiles `legacy/` into `dist/`; legacy
adapters reference the engines and logger in `lib/`, so `dist/` contains no
engine implementation. Both output directories are included in the package.

Run the Jest suites by source tree or generator. The source and legacy
commands build first. Both entry points share the engines; their tests live
under `test/src/engines/` and run only once in `npm test`.

```sh
npm run test:src
npm run test:legacy
npm run test:static
npm run test:dynamic
npm run test:dynamic:cookbook
```

## Spec Test Suite

`test/spec/sections/` is the single source of truth for the Declgen
specification guide: every scenario is a directory whose fixture runs against
the generator and whose description/sample can be exported into generated
documents. `test/spec/SUMMARY.md` is checked in; `test/spec/docs/` is generated
by the renderer and ignored. The `test/spec/framework/` tool keeps the suite,
the generated documents, and the generator from drifting apart:

```sh
npm run test:spec      # build, then run the spec suite (self-tests + cases) via Jest
npm run test:spec-kit  # framework unit tests only
npm run spec:lint      # structural/content lint over test/spec
npm run spec:render    # regenerate test/spec/docs/*.md (use -- --check in CI)
npm run spec:new -- <parent/path> <slug>   # scaffold a new case
```

Golden outputs (`output/`, `sample.output.d.ats`) are only written by
`node test/spec/framework/dist/cli.js test --update` and must be reviewed by
a human before committing. Cases under `sta2dyn/` are marked `pending` until
the static generator is wired into the suite.

## Repository Layout

```text
declgen/
├── src/
│   ├── abilities/
│   │   ├── project/                # Project discovery, selection and SDK access
│   │   ├── interop-config/         # Configuration validation, editing and commit
│   │   ├── entry-resolution/       # Configured and target-owned source entries
│   │   ├── compiler-config/        # Build and explicitly write target configs
│   │   ├── dependency-analysis/    # Source indexes and dependency closures
│   │   ├── declaration-planning/   # Target ownership and expected outputs
│   │   ├── declaration-generation/ # Static and dynamic adapters
│   │   ├── artifact-management/    # Declaration roots and writes
│   │   └── cache-management/       # Cache layout, snapshots, locking policy and cleanup
│   ├── workflows/                  # Generate runner and stages, Add and Clean
│   ├── infrastructure/             # Storage, atomic writes, file locks, worker pools, sessions and timing
│   ├── engines/
│   │   ├── contracts/              # Shared engine and hvigor configuration types
│   │   ├── static/                 # Static declaration generation and process scheduling
│   │   └── dynamic/                # Dynamic declaration transformation pipeline
│   ├── shared/                     # Generation request, TS option reader and worker protocol
│   ├── diagnostics/                # Diagnostic engine, worker transport and emitters
│   ├── logger/                     # Logging facade and main-thread backends
│   ├── entrypoints/                # CLI commands, context and presenters
│   ├── composition/                # Generation workflow and execution resource wiring
│   └── main.ts                     # CLI process entry point (lib/main.js)
├── legacy/
│   ├── entry.ts                    # Hvigor programmatic entry point (dist/entry.js)
│   ├── adapter/                    # Legacy engine adapters
│   ├── runner/                     # Frozen runner, context and stages
│   ├── buildConfig.ts              # Shared BuildConfig contract re-export
│   ├── errors.ts                   # Shared legacy error re-exports
│   ├── predefine.ts
│   └── utils.ts
├── test/
│   ├── src/                        # Mirrors src/ by module, including CLI integration and shared engines
│   ├── legacy/                     # Hvigor entry, runner stages and utilities
│   ├── dynamic/                    # Cookbook framework, fixtures and test lists
│   └── spec/                       # Spec test suite (case dirs are the spec source of truth)
│       ├── framework/              # spec-kit: lint / render / test / new commands
│       └── ut/                     # spec-kit self-tests
├── scripts/
└── package.json
```
