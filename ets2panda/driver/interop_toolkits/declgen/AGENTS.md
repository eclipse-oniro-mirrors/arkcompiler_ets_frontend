# declgen Module

> Maintenance: When using an agent to modify code, any new code structure or functional feature must be reflected in this AGENTS.md in the same change.

Before planning or editing, read `docs/knowledge/ets2panda/Driver_Knowledge_Base.md` (repository-relative) and follow the root verification/evidence rules.

**Name**: declgen
**Purpose**: Generates interop declaration files (`.d.ets`) across the ArkTS-Sta / ArkTS-Dyn language boundary. Invoked by hvigor during project builds (programmatic entry only); also usable as a standalone dynamic-side CLI. Part of `interop_toolkits` (siblings: `common`, `dependency-resolver`, `gluegen`).
**Primary Language**: TypeScript. Node.js 18+ required.

This is **not** `ets2panda/declgen_ets2ts` (the C++ `.d.ets` generator): that engine sits behind this package's static pipeline via `@es2panda/bindings`. `test:static:ut` here covers only the TS orchestration layer; changes on the C++ side run the `ets2panda/declgen_ets2ts/AGENTS.md` §4 gates (`ninja declgen-ets2ts-plugin-test` + `declgen-ets-test_namecache`). Parent guides: `../../AGENTS.md` (driver module) and the repo-root `AGENTS.md`.

## 1. Commands

Mandatory gate: `npm test` (ut + dynamic + static); everything else here is on-demand. Test execution guide (prerequisites, sibling rebuild order, verified baselines): [TESTING.md](TESTING.md).

```bash
npm install                # see install quirks below; network access required
npm run build              # clean + tsc -> dist/ + write impl hash (see Generated files)
npm run build:debug        # same, with source maps

npm test                   # test:ut + test:dynamic + test:static
npm run test:ut            # build, then application + legacy Jest suites (engine groups run separately)
npm run test:src           # build, then test/src/ including shared engine tests
npm run test:legacy        # build, then test/legacy/ only
npm run test:dynamic       # dynamic ut + cookbook (cookbook needs build:cookbook, run automatically)
npm run test:static        # jest test/src/engines/static/
npm run test:spec          # full spec chain: build + build:spec-kit + jest test/spec
npx jest --runTestsByPath test/src/workflows/clean.test.ts
npx jest test/spec -- -t '<case-relPath>'   # single spec case

npm run lint               # eslint src test
npm run format:check       # prettier --check .
```

Mirror the production module in `test/src/` or `test/legacy/`. Keep shared engine Jest tests in `test/src/engines/`, Cookbook data in `test/dynamic/` and spec cases in `test/spec/`. Build before direct Jest runs that load compiled workers from `lib/`.

## 2. Local dependencies — rebuild sibling `dist/` before running

declgen consumes three local `file:` siblings; their compiled `dist/` is effectively part of declgen's build input:

| Package | Path (from here) | Provides |
|---|---|---|
| `@interop-toolkits/common` | `../common` | file indexing, ArkTS config generation, interop-config parsing, diagnostics, pipeline infra, logger |
| `dependency-resolver` | `../dependency-resolver` | static + dynamic dependency resolution |
| `@es2panda/bindings` | `../../../bindings` | static declaration generator (es2panda TS bindings) |

`node_modules` entries for these are **symlinks** into the sibling source dirs: sibling changes surface here without reinstall (no `npm install` needed), but types/exports resolve from each sibling's `dist/` (`common` → `dist/index.d.ts`, `dependency-resolver` → `dist/entry.d.ts`). **A stale sibling `dist/` breaks declgen's test compile** with TS2551-style "property does not exist" errors — hit in practice when `common`'s `src/` gained `INTEROP_CONFIG_ERROR_CODE` a month after its last build.

Build order (mirrors the GN action chain in `BUILD.gn`): `common` → `dependency-resolver` → `bindings` → `declgen`.

Pre-run rule — after pulling changes or editing any sibling, rebuild it before running declgen tests:

```bash
(cd ../common && npm run build)               # clean + tsc; needed whenever common changed
(cd ../dependency-resolver && npm run build)  # only if it changed
(cd ../../../bindings && npm run build)       # only if it changed
npm run build && npm test
```

## 3. Freshness check: what needs rebuilding before tests

Five prebuilt inputs feed the test suites; check them before running so only stale layers get rebuilt:

| Layer | Source -> artifact | Staleness check (non-empty = stale) | Needed by | Rebuild when stale |
|---|---|---|---|---|
| sibling `common` | `../common/src` -> `../common/dist` | `find ../common/src -name '*.ts' -newer ../common/dist/index.js` | every suite (type-check + runtime) | `npm run build` in `../common` |
| sibling `dependency-resolver` | `../dependency-resolver/src` -> `../dependency-resolver/dist` | `find ../dependency-resolver/src -name '*.ts' -newer ../dependency-resolver/dist/entry.js` | every suite | `npm run build` in `../dependency-resolver` |
| sibling `bindings` | `../../../bindings/src` -> `../../../bindings/dist` | `find ../../../bindings/src -name '*.ts' -newer ../../../bindings/dist/index.js` | every suite (runtime via node_modules symlink) | `npm run build` in `../../../bindings` |
| own `dist/` | `src/*.ts` -> `dist/` | `find src -name '*.ts' -newer dist/entry.js` | standalone CLI only (`node dist/dynamic/main.js`, `npm run declgen:dynamic-standalone`) | `npm run build` |
| cookbook / spec-kit builds | `src` -> `build/`, `test/spec/framework/dist` | n/a — built automatically | `test:dynamic:cookbook`, `test:spec` | none; their test scripts build first |

Quick one-shot check (any output = that layer needs a rebuild):

```bash
find ../common/src -name '*.ts' -newer ../common/dist/index.js | head -3
find ../dependency-resolver/src -name '*.ts' -newer ../dependency-resolver/dist/entry.js | head -3
find ../../../bindings/src -name '*.ts' -newer ../../../bindings/dist/index.js | head -3
find src -name '*.ts' -newer dist/entry.js | head -3
```

Rules and traps:

- A stale sibling `dist/` breaks the jest compile itself (TS2551-style "property does not exist" errors), not just individual cases — rebuild siblings FIRST, then rerun the suites.
- `node_modules` symlinks resolve directly from each sibling's `dist/`: a rebuilt sibling takes effect immediately, no copy step. Unlike `driver/build_system` (whose `build-tools/` is a copy of sibling artifacts and must be re-copied after sibling rebuilds), there is no copy layer here to forget.
- Jest compiles TypeScript via `tsconfig.test.json`; worker integration also needs a fresh `lib/`. `test:ut`, `test:src`, `test:legacy` and `test:spec` build automatically.
- The mtime check detects "src changed but dist not rebuilt". It cannot detect the reverse direction (dist rebuilt, nothing else to do here — see the symlink rule above).
- If all layers are fresh, run tests directly: `npm test`.

## 4. Install quirks

- `typescript` in `package.json` is aliased to `npm:ohos-typescript@4.9.5-r9` — the OpenHarmony fork (superset of upstream TS). Do not "fix" it to plain `typescript`.
- `postinstall` runs `scripts/install-tsc.sh`: clones `third_party_typescript` from gitcode.com into `third_party/`, builds it with `npm pack`, and **overwrites `node_modules/typescript`** with the result. Needs network; `third_party/` is a temp dir and is cleaned afterwards.
- `.npmrc` sets `legacy-peer-deps=true` — required, otherwise npm ERESOLVE fails because the `r9` prerelease tag does not satisfy ts-jest / typescript-eslint peer ranges.

## 5. Architecture

- Keep each ability's English README aligned with its public API, rules, dependencies and side effects. Update the [ability guide](src/abilities/README.md) when adding or removing abilities or changing their relationships or effects.
- CLI generation workers call `src/abilities/declaration-generation/index.ts`. Keep engine configuration and output handling inside `staticAdapter.ts` and `dynamicAdapter.ts`, not in scheduling. Await static before dynamic; import the static engine lazily. Do not infer writes from planned outputs. `src/shared/readTsCompilerOptions.ts` reads raw compiler options for preparation, dependency resolution and dynamic generation.

- CLI: `src/workflows/generate/generationPlan.ts` and `resolve-entries` use `src/abilities/entry-resolution/`. Build compiler configs before explicitly writing them. After dependency resolution, `src/abilities/declaration-planning/` assigns shared sources and maps expected artifacts without writes. Keep `DeclarationPlan` distinct from the serialized `GenerationPlan` request.
- `src/workflows/` owns Add, Generate and Clean, not presentation or exit codes. `src/composition/` wires the runner and session factory. The runner holds the project lock from snapshot publication through `GenerationSession` shutdown in `finally`; never share global pools.
- `src/abilities/cache-management/` owns cache paths, snapshots and cleanup. Use its public entry from CLI and workflows. `artifact-management/` owns declaration paths and writes only. Keep generic atomic writes and locks in `src/infrastructure/filesystem/` and private cache algorithms in the engines.
- Use `src/abilities/` public entries for project selection, interop configuration, compiler configs, dependency analysis and artifact management. Do not restore `src/modules/` or import workflows from abilities. `src/infrastructure/` owns cache, timing, worker and session mechanisms. Rebuild `lib/infrastructure/worker/` via `npm run build` before Worker tests.
- SDK selection: `src/abilities/project/sdk/select.ts` resolves `SdkLayout.roots.static/dynamic` separately for OHOS and HMS. New flattened `ets` and separate `ats` components are preferred; `ets/dynamic` and `ets/static` remain the migration fallback. ATS is an optional component so legacy SDKs remain valid. API, build-tools, interop and external static API paths all derive from these selected roots.
- The CLI runner in `src/workflows/generate/runner.ts` executes `resolve-entries` → `prepare` → `resolve-dependency-closure` → `deduplicate-closures` → `generate-declarations`.
- The Hvigor entry `legacy/entry.ts` retains its own runner. Cross-language references are preserved as sentinel nodes; a file reached across a language boundary but absent from interop config fails with an invalid-interop-configuration error before generation.
- Both entries use the original `interopEntries.static` / `dynamic` lists and `dependency.package` / `dependency.source` selections. Keep `add` output readable by the Common module-table resolver. Read project build options separately.
- Preserve the Hvigor `114` logger and the runner's `Declgen error` rejection boundary. Use `legacy/errors.ts` for structured pipeline failures and the legacy static adapter for worker errors. Do not route them through CLI filtering, deduplication or the `120` diagnostic sink.
- `src/dynamic/`: standalone dynamic pipeline (stages/, cache/, plugin/). Own CLI in `src/dynamic/main.ts` (auto-runs `main()`): `node dist/dynamic/main.js -p <tsconfig> -o <outDir> [--cache-dir <path>] [--no-cache]` (`--no-cache` ≡ `DECLGEN_NO_CACHE=1`). Has an incremental cache keyed by file state + `DECLGEN_IMPL_HASH` + registered plugins.
- `src/static/`: static-side declaration generation with a DAG scheduler and workers, calling `@es2panda/bindings`.
- Plugin system (dynamic pipeline): stages register at symbolic extension points, never raw pipeline indices; adding/removing/version-bumping a plugin invalidates the global cache. See `src/dynamic/plugin/README.md`.

## 6. Spec test suite (test/spec/) — SSOT workflow

`test/spec/sections/` (direction `dyn2sta`/`sta2dyn` × topic × case) is the single source of truth: each case is both an executable test and spec documentation material. `sta2dyn/` cases are `pending` until the static generator is wired in.

- Golden outputs (`output/`, `sample.output.d.ets`) are only written by `node test/spec/framework/dist/cli.js test --update` and must be human-reviewed; they carry license headers — never hand-edit.
- Rendered docs are generated by `npm run spec:render` — do not hand-edit; `spec:render -- --check` is the CI byte-comparison gate.
- `npm run spec:new -- <parent/path> <slug>` scaffolds a new case; `SUMMARY.md` controls chapter order; `spec.config.json` holds docId / bilingual titles.
- spec-kit framework self-tests: `npm run test:spec-kit`.

## 7. GN route (BUILD.gn)

Two build routes exist: local npm (above) and GN. GN does **not** build in this directory: sources are copied to `$gen_dir/interop_toolkits_workspace/declgen` (see `../workspace.gni`), then `install_common_pkg` → `install_dependency_resolver_pkg` → `install_bindings_pkg` (builds `@es2panda/bindings` from source via `ets2panda/bindings:build_bindings`) → `build_declgen_pkg` packs `declgen.tgz`. The GN route installs the prebuilt OpenHarmony TypeScript via `../ci-build/compile_declgen.sh` instead of the gitcode clone.

- `declgen_sources` in `BUILD.gn` is an explicit file list: **every new file under `src/` must be added there**, otherwise the GN build silently ships without it.
- Run the workspace `./build.sh` from the OpenHarmony root (this repo has no `build.sh`).

## 8. Known quirks

- The `bin` entry `declgen-s2d → dist/cli.js` in `package.json` is stale — no `src/cli.ts` exists and the build never produces `dist/cli.js`. The working standalone CLI is `node dist/dynamic/main.js`.
- `src/dynamic/cache/implHash.generated.ts` is a dev placeholder (`dev-uncommitted`), overwritten by `npm run write-dynamic-impl-hash` during every build. Do not hand-edit.
- `tsconfig.json` compiles only `src/` (rootDir `src` → outDir `dist`, strict); tests are compiled by ts-jest with `tsconfig.test.json`, not by `npm run build`.
- `jest.config.js` `testMatch` covers all `test/**/*.test.ts` — no whitelist trap (unlike `driver/build_system`).
