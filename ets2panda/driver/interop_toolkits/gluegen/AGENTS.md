# gluegen Module

> Maintenance: When using an agent to modify code, any new code structure or functional feature must be reflected in this AGENTS.md in the same change.

Before planning or editing, read `docs/knowledge/ets2panda/Driver_Knowledge_Base.md` (repository-relative) and follow the root verification/evidence rules.

**Name**: gluegen (npm package name: `glue-generator`)
**Purpose**: Generates the interop symbol-map JSON (glue metadata) for static ArkTS sources participating in interoperability — exported symbols, runtime names, resolved re-exports. Invoked by hvigor during project builds. Two components: TypeScript wrapper (`src/`) + native C++ generator (`native/`, links es2panda frontend).
**Primary Language**: TypeScript + C++. Node.js 18+ for the wrapper.

Sibling of `declgen` / `common` / `dependency-resolver` in `interop_toolkits`. Parent guides: `../../AGENTS.md` (driver module) and the repo-root `AGENTS.md`.

## 1. Commands — TypeScript wrapper

Mandatory gates for this package: `npm test` below plus the native `gluegen_unit_tests` / `gluegen_e2e_tests` ninja targets (§2); `lint` and `format:check` are on-demand. Test execution guide: [TESTING.md](TESTING.md).

```bash
npm install                          # required first: node_modules is absent in a fresh checkout
npm run build                        # clean + tsc -> dist/
npm run build:debug                  # source maps
npm test                             # jest (test/ut only; ts-jest, no prior build needed)
npx jest test/ut/<suite>.test.ts     # single suite
npm run lint                         # eslint src test
npm run format:check                 # prettier --check .
```

No `.npmrc`, no postinstall, plain `typescript@5.5.4` devDependency — unlike declgen, this package does **not** use ohos-typescript. Install works offline apart from the local `file:../common` dependency.

## 2. Commands — native generator (CMake via the static_core build)

The native side builds from the existing static_core CMake build dir, which already registers gluegen as `tools/es2panda/driver/interop_toolkits/gluegen`:

```bash
BUILD=/home/wanquan/code/arkcompiler/runtime_core/static_core/build
ninja -C $BUILD gluegen              # native exe -> $BUILD/bin/gluegen
ninja -C $BUILD gluegen_unit_tests   # gtest binary under bin-gtests/
ninja -C $BUILD gluegen_e2e_tests    # builds gluegen, then runs the e2e suite
```

- `test/native/unit/` links gluegen sources in-process via `panda_add_gtest` (deliberately not `ets2panda_add_gtest`, which would bundle the full es2panda compiler).
- `test/native/e2e/` is black-box — spawns the real binary:
  - `positive-cases/` expect exit 0 plus a byte-compare against `expected/output.json`. A **syntax error in the input is a normal terminal outcome** (`{"status":"syntax-error"}`, exit 0), not a tool failure.
  - `negative-cases/` expect a non-zero exit (bad CLI args / missing config / missing source) and that `--output` was **not** created — a partial glue file must never be left behind.
  - Direct runner: `node test/native/e2e/runner/run-e2e.js --gluegen-binary <path> --default-arktsconfig <path> ...`; `--run-prefix` supports qemu cross builds. `case.json` schema is documented in `test/native/e2e/README.md`.
- Native CLI reference (options, `--single-file-emit`, report semantics): `native/README`.

## 3. Freshness check: what needs rebuilding before tests

Two independent chains feed the test suites — a TS wrapper chain and a native chain —
with different staleness semantics:

| Chain | Layer | Staleness check (non-empty = stale) | Needed by | Rebuild when stale |
|---|---|---|---|---|
| TS wrapper | sibling `common` | `find ../common/src -name '*.ts' -newer ../common/dist/index.js` | every jest suite (type-check + runtime) | `npm run build` in `../common` |
| TS wrapper | own `dist/` | `find src -name '*.ts' -newer dist/entry.js` | CLI / hvigor entry only — `npm test` never executes `dist/` (ts-jest compiles via `tsconfig.test.json`) | `npm run build` |
| native | gluegen + gtest binaries | `ninja -C $BUILD -n gluegen gluegen_unit_tests gluegen_e2e_tests` shows Compiling/Linking steps | native unit + e2e suites | just run the real ninja target (ninja rebuilds automatically) |
| native | `bin/` native binary copy | n/a locally | `npm pack` only (`scripts/check-native-binary.js`) | GN chain copies it; local CMake tests use `$BUILD/bin/gluegen` |

Quick one-shot check (any output = that layer needs attention):

```bash
find ../common/src -name '*.ts' -newer ../common/dist/index.js | head -3
find src -name '*.ts' -newer dist/entry.js 2>/dev/null | head -3
ninja -C $BUILD -n gluegen gluegen_unit_tests gluegen_e2e_tests | grep -E 'Compiling|Linking' \
  && echo "NATIVE REBUILD"
```

Rules and traps:

- TS side mirrors declgen: a stale `common/dist` breaks the jest compile itself
  (TS2551-style errors) — rebuild `common` first. A stale own `dist/` does NOT affect
  `npm test`; it only matters for the real CLI / hvigor entry points. A missing
  `dist/` (fresh checkout — the package ships without it) likewise only blocks CLI
  use; run `npm run build` once if the CLI is needed.
- `ninja -n` dry-run can UNDER-report on the native side: the routine `Re-checking
  globbed directories` / `Re-running CMake` step regenerates `build.ninja`, and the
  first real invocation afterwards may re-link binaries via the
  `cross_values`/`asm_defines` chain (observed: dry-run shows 2 routine steps, the
  real run then performs ~130 steps ending in a link). Harmless — ninja resolves it
  automatically; never treat a clean dry-run as "the next real run will do nothing".
- `ninja gluegen_unit_tests` only BUILDS the gtest binary — run it manually for
  results: `LD_LIBRARY_PATH=$BUILD/lib $BUILD/bin-gtests/gluegen_unit_tests`.
  `ninja gluegen_e2e_tests` builds and runs the suite in one target.
- Cross-check with git: `git -C <ets_frontend> status --porcelain -- ets2panda/driver/interop_toolkits/gluegen`
  — clean tracked files mean no source drift since the last build.
- If both chains are fresh: run `npm test` directly, plus the native ninja targets above.

## 4. Architecture

- Two entry points: programmatic `runGluegen(buildConfig)` (`src/entry.ts`, used by hvigor) and the CLI `gluegen <build-config.json>` (`src/cli.ts`; the `bin` entry is real here, unlike declgen).
- Wrapper pipeline stages: `configuration` (validate build config, resolve module graph, read interop config) → `prepare` (collect static sources, write `fileInfo.txt`) → `arktsconfig` (generate the main module's `arktsconfig.json`) → `generation` (invoke the native generator, handle its report).
- The native executable path comes from the build config (`runtime.nativeExecutablePath`) — the wrapper never auto-discovers the binary.
- Intermediates under `cachePath`: `projectionConfig.json`, `gluegen/fileInfo.txt`, `<packageName>/arktsconfig.json`, `gluegen/report.json`.
- Native contract: an empty `fileInfo.txt` is a successful no-op; exit codes are 0 = success, 1 = generation diagnostic, 2 = internal failure; invocations sharing project or cache paths must be serialized by the caller.

## 5. Dependencies

Only local sibling dep: `@interop-toolkits/common` (`file:../common`). Same rule as declgen: types resolve from `../common/dist`, so if `common/src` is newer than `common/dist`, rebuild it first (`(cd ../common && npm run build)`) before running wrapper tests. Full failure mode and fix: `../declgen/AGENTS.md` → "Local dependencies".

## 6. GN route (BUILD.gn)

Chain: `gluegen_native` (`ohos_executable`, links `libes2panda_frontend_static` / `libes2panda_public_frontend_static` + runtime_core packages; output `$root_out_dir/arkcompiler/ets_frontend/gluegen[.exe]`) → `copy_gluegen_native_to_workspace` (binary → workspace `bin/`) → `install_common_pkg` → `build_gluegen_pkg` (packs `gluegen.tgz`).

- `gluegen_sources` (TS) **and** the `sources` list in the `gluegen_native` target (C++) are explicit file lists — add every new file to the right list or the GN build silently ships without it.
- `is_linux` links `stdc++fs` — the filesystem-compatibility rule in the repo-root `AGENTS.md` applies here.
- Run the workspace `./build.sh` from the OpenHarmony root (this repo has no `build.sh`).

## 7. Quirks

- Package name is `glue-generator`; the directory, binary, and GN target are all `gluegen`.
- `jest.config.js` `testMatch` = `test/ut/**/*.test.ts` only — `test/types/` is compile-time type checking (`tsconfig.test.json` includes `src` + `test`), `test/native/` is C++.
- `tsconfig.json` is stricter than the sibling packages: `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `moduleResolution: nodenext`.
- `scripts/check-native-binary.js` guards that `bin/` holds the native binary before `npm pack`, but its `prepack` lifecycle is **not wired** in package.json — the GN chain handles the binary copy; run it manually if you pack by hand.
