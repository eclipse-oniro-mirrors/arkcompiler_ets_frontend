# build_system Module

> Maintenance: When using an agent to modify code, any new code structure or functional feature must be reflected in this AGENTS.md in the same change.

Before planning or editing, read `docs/knowledge/ets2panda/Driver_Knowledge_Base.md` (repository-relative) and follow the root verification/evidence rules.

`ArkTS2.0_build_system` — TypeScript npm package that drives ArkTS 1.2 compilation. hvigor calls `build()` in `src/entry.ts`; the CLI form is `node ./dist/entry.js <build_config.json>` (each demo under `test/` has its own `build_config.json`).
Dynamic interop incremental builds retain declaration paths even when deleted, invalidate affected static importers, and leave the missing-dependency diagnostic to static compilation.
Static SDK path scanning collects both `.d.ets` and `.d.ats` declarations and strips the declaration suffix from `compilerOptions.paths` values; plain `.ats` files are not collected.

Architecture, pipeline, worker communication, and plugin hooks are documented one level up: read `../AGENTS.md` (driver module) first. `BuildConfig` field reference: `../docs/build-config.en.md`; multi-sourceRoots builds: `../docs/target-build.en.md`. This file covers package-level commands and traps only.

## 1. Commands

```bash
npm install            # once; pulls in @es2panda/bindings via file:../../bindings
npm run build          # clean + tsc -> dist/ (tsconfig: strict, rootDir src, outDir dist)
npm run build_debug    # same, with source maps

npm run ut_test                    # jest test/ut (ts-jest; no prior build needed)
npx jest test/ut/loggerTest        # single suite (path must be inside the jest.config.js whitelist)
npx jest test/ut/loggerTest -t "<case name>"   # single test case
npm run plugin_test                # test/plugin (KitImportTransformer, @kit import transform)

npm run demo_entry1_2:gen_abc      # single e2e demo: node ./dist/entry.js test/e2e/demo_entry1_2/build_config.json
npm run actual_test                # full e2e aggregate (~40 demos); needs mock_sdk setup + env vars, see "E2E tests"
TEST=<npm-script-name> npx jest --testMatch='**/test/e2e/*.test.ts' --testPathIgnorePatterns='test/ut/'   # e2e jest gate; do NOT use build_system_Etest (see E2E traps)
npm run run_tests:ci               # npm run build && npm run actual_test (full aggregate)
```

E2E always requires `npm run build` first (demo scripts invoke `node ./dist/entry.js`), and e2e jest tests throw unless `TEST` names an existing npm script.

## 2. Jest traps

- `jest.config.js` `testMatch` is a **whitelist** of 11 directories under `test/ut`. `ut_test` runs only those 21 suites; anything else under `test/ut` is **silently skipped** — `npx jest test/ut/initTest` fails with `No tests found` for non-whitelisted paths.
- Currently outside the whitelist (8 files): `build_framework_modeTest`, `compile_WorkerTest`, `declgen_workerTest`, `initTest`, `plugins_driverTest`, `process_build_configTest`, `utilsTest`, `safeRealpath.test.ts`. `npm run build_system_Utest` overrides `testMatch` to run all 27; 7 of these currently fail (stale tests — e.g. `init_koala_modules.test.ts` no longer compiles against the current `BuildConfig`).
- A new test directory under `test/ut` must be added to `jest.config.js` `testMatch`, otherwise it never runs.
- Coverage is always on (`collectCoverage: true`); reports are written to `dist/coverage`.
- `tsconfig.json` includes only `src/` — test files are compiled by ts-jest, not by `npm run build`.

## 3. E2E tests

### 3.1 One-time setup: assemble `test/mock_sdk/build-tools` (not in git)

CI builds the toolchain in the "typescript driver build" job, assembles `build-tools/`, stashes it as `ts_driver.zip`, and the test job only creates a symlink (see `ts-driver-mock-sdk-build.md` at the workspace root, local CI analysis, not in this repo). Local equivalent:

```bash
# 0. Notation: STATIC_ROOT=<workspace>/arkcompiler/runtime_core/static_core, DRIVER=this package
# 1. CMake-build the toolchain (an existing build dir works; this is incremental)
cmake $STATIC_ROOT -GNinja -DCMAKE_BUILD_TYPE=Debug \
  -DCMAKE_TOOLCHAIN_FILE=cmake/toolchain/host_clang_14.cmake -B <build_dir>
ninja -C <build_dir> ark_link public dependency_analyzer etsstdlib
#    produces: bin/{es2panda,dependency_analyzer,arktsconfig.json}, lib/ (incl. lib/bindings/public.node),
#    plugins/ets/etsstdlib.abc
# Notes: bindings are enabled unconditionally on Linux (tools/es2panda/CMakeLists.txt:
# PANDA_TARGET_LINUX); the CI flag -DPANDA_TS_BINDINGS=ON is ignored by this tree (harmless).
# bin/arktsconfig.json embeds build-dir-relative paths, so the CI arktsconfig patch step is not needed.

# 2. Assemble build-tools/ (mirrors ts_driver_build.sh)
mkdir -p $DRIVER/build-tools/bindings $DRIVER/build-tools/ets2panda
cp -r ../../bindings/dist         build-tools/bindings/dist      # prebuilt; rebuild via `npm run run` in ets2panda/bindings
cp    ../../bindings/package.json build-tools/bindings/
cp -r <build_dir>/bin             build-tools/ets2panda/bin
cp -r <build_dir>/lib             build-tools/ets2panda/lib
cp    <build_dir>/plugins/ets/etsstdlib.abc build-tools/ets2panda/lib/

# 3. Symlink into mock_sdk — THREE levels up (two and the link dangles, readlink -f returns empty)
mkdir -p test/mock_sdk/build-tools
ln -sfn ../../../build-tools/ets2panda test/mock_sdk/build-tools/ets2panda
```

### 3.2 Freshness check: what needs rebuilding before e2e

E2E consumes four separately built layers. Before re-running tests, check which layers are stale — rebuilding only what changed:

| Layer | Source -> artifact | Staleness check | Rebuild when stale |
|---|---|---|---|
| 1. C++ compiler | `$STATIC_ROOT` -> CMake build dir | `ninja -C <build_dir> -n ark_link public dependency_analyzer etsstdlib` shows compile/link steps | `ninja -C <build_dir> ark_link public dependency_analyzer etsstdlib` |
| 2. TS driver | `src/*.ts` -> `dist/entry.js` | `find src -name '*.ts' -newer dist/entry.js` is non-empty | `npm run build` (clean + full tsc; no incremental mode) |
| 3. bindings | `bindings/src` -> `build-tools/bindings/dist` | `find ../../bindings/src -name '*.ts' -newer build-tools/bindings/dist/index.js` is non-empty | `npm run run` in `ets2panda/bindings`, re-copy `dist` |
| 4. Assembly | CMake build dir -> `build-tools/` | any of `bin/{es2panda,dependency_analyzer}`, `lib/{etsstdlib.abc,bindings/public.node}` newer on the source side | re-copy per step 2 of the one-time setup (no recompile) |

Quick one-shot check:

```bash
B=<cmake_build_dir>; D=$PWD/build-tools/ets2panda
ninja -C $B -n ark_link public dependency_analyzer etsstdlib | grep -E 'Compiling|Linking' && echo "LAYER1 STALE"
find src -name '*.ts' -newer dist/entry.js | grep -q . && echo "LAYER2 STALE"
find ../../bindings/src -name '*.ts' -newer build-tools/bindings/dist/index.js | grep -q . && echo "LAYER3 STALE"
for f in bin/es2panda bin/dependency_analyzer lib/etsstdlib.abc lib/bindings/public.node; do [ "$B/$f" -nt "$D/$f" ] && echo "LAYER4 STALE: $f"; done
```

Rules and traps:

- Layer 1 is the upstream of layer 4: a C++ change makes both stale (rebuild, then re-copy). Layers 2-3 are independent.
- `Re-checking globbed directories` / `Re-running CMake` in the ninja dry-run is routine glob re-checking, NOT a staleness signal; only actual `Compiling`/`Linking` steps count.
- Layer 2 `npm run build` is always full (clean + tsc, no `.tsbuildinfo`), so mtime comparison is the only cheap way to decide whether it is worth running.
- Cross-check with git: `git -C <runtime_core> status --porcelain -- static_core` and `git -C <ets_frontend> status --porcelain -- ets2panda/driver/build_system/src ets2panda/bindings` — clean tracked files mean no source drift since the last build.
- If all four layers are fresh, e2e needs no rebuild: `source ./env.sh && npm run actual_test` directly.

### 3.3 Environment variables (required in every new shell)

`source ./env.sh` if present (untracked local helper that derives all paths from its own location), otherwise export:

| Variable | Value | Consumer |
|---|---|---|
| `absolute_path_to_build_system` | this package dir | `${...}` placeholders in every e2e `build_config.json` (`substituteEnvVarsInJSON` at runtime) |
| `absolute_path_to_stdlib` | `$STATIC_ROOT/plugins/ets/stdlib` | placeholders in `test/multi_file`, `test/two_files`, `test/bytecode_obfuscation_release` |
| `BUILD_DIR` | `$DRIVER/build-tools/ets2panda` | `dependency_analyzer` path resolution (`src/init/process_build_config.ts`) |
| `BINDINGS_PATH` | `$BUILD_DIR/lib/bindings` | native `public.node` load in `@es2panda/bindings` (fallback: `ets2panda/bindings/public.node`) |

Missing vars fail immediately: `Error: absolute_path_to_build_system environment variable is not set` (`src/util/utils.ts`).

### 3.4 Running

```bash
source ./env.sh && npm run actual_test                                        # full aggregate
source ./env.sh && node ./dist/entry.js test/e2e/<demo>/build_config.json     # single demo
source ./env.sh && TEST=<npm-script> npx jest --testMatch='**/test/e2e/*.test.ts' --testPathIgnorePatterns='test/ut/'
```

The jest gate resolves `TEST` to an npm script, executes it, then checks artifacts (`test/e2e/{compile,dynamicIncrement,checkHash}.test.ts`).

### 3.5 E2E traps

- `npm run build_system_Etest` hardcodes `TEST=demo_entry1.2_hsp1.1:gen_abc` inline, so an outer `TEST=` is overridden. That demo fails on its own (`F0028: Cannot resolve 'hsp'`, needs declgen decls for the 1.1 hsp) and is excluded from the `actual_test` aggregate — do not use it as a health check. Use the direct `npx jest` form.
- `actual_test:incremental_build` = `IncrementCompileTest1/2/3`, which `sed`-mutate fixture sources (`IncrementDemo`, `IncrementDynamicDemo`) and never restore them (no `git checkout` anywhere in `package.json`; CI survives via fresh checkout). Run `git checkout -- test/e2e` after every `actual_test`, or the mutation accumulates (`(modified) (modified)`).
- `public.node` is a hard runtime dependency of every build: `Ets2panda` constructor -> `initKoalaModules` -> `@es2panda/bindings` -> native module. An empty `lib/bindings/` (target never built) fails at instance creation, so the `public` ninja target is mandatory, not optional.
- `actual_test:obfuscation_config_test` additionally needs koala UI plugins under `test/mock_sdk/ets/static/build-tools/ui-plugins/` plus `libarktsPath` (OpenHarmony repo: `developtools/ace_ets2bundle/ets1.2/libarkts`, see `src/init/init_koala_modules.ts`); the build-tools setup above does not provide them.
- Source `build_config.json` files use `${...}` placeholders, not absolute paths (only generated outputs under `test/e2e/*/dist/cache/` contain absolute paths) — no `sed` needed. The README "How to Run" alternatives (per-dir soft links for `lib`/`bin`, or `pandaSdkPath`/`pandaStdlibPath` in the config) are older methods.
- `ut_test` does not need any of this (jest whitelist under `test/ut`); only e2e paths depend on mock_sdk and the env vars.

## 4. Environment quirks

- Node >= 14 (`engines`).
- Koala toggles: `USE_KOALA_LIBARKTS`, `USE_KOALA_UI_PLUGIN`, `USE_KOALA_MEMO_PLUGIN`.
- Perf profiling: enable in `src/util/record_time_mem.ts` (`RECORD_TYPE.ON_TYPE`, default `OFF`; the README's `src/utils/` path is stale); the report `bs_record_perf.csv` lands at the project root.
- `dist/` is gitignored; `npm run clean` removes it (honors `npm_config_outdir`).
- `eslint.config.mjs` exists, but eslint and `@typescript-eslint/*` are **not** in `devDependencies` and there is no lint script — `npx eslint .` fails resolving the config imports.

## 5. GN packaging

`BUILD.gn` action `build_build_system` runs `build_build_system.py`: copies the source to an isolated temp dir, builds `@es2panda/bindings` into `node_modules/@es2panda/bindings` (plus `public.node` when the GN build produced it), runs `npm run build`, then copies `dist/`, `node_modules/`, and `package.json` to `$target_gen_dir/build-system`. Editing TS here does not reach the GN deliverable until this action reruns.
