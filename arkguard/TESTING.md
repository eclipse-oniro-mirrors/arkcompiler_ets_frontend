<!--
Copyright (c) 2026 Huawei Device Co., Ltd.
Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
-->

# ArkGuard Testing Guide

Which checks a change needs is defined by the [ArkGuard verification rules](AGENTS.md#53-test-selection-rules).
Run every command in this page from `arkguard/` in the `ets_frontend` checkout unless a working directory is given explicitly.

## Build and Prerequisites

**Working directory**　`arkguard/`

**Prerequisites**

- Node.js compatible with the locked tooling. This checkout was verified with Node 20.20.2. With Node 26.13.1, `mocha@10.2.0` fails to start its CLI because its `yargs@16.2.0` dependency is loaded as ESM (`ReferenceError: require is not defined in ES module scope`). Use a compatible Node version and record it with the results.
- The OpenHarmony TypeScript compiler (`ohos-typescript`), matching the branch being tested. It is normally installed by `./scripts/install_tsc.sh`, which packs `../../../third_party/typescript` relative to `arkguard/` in the OpenHarmony source tree. A plain upstream `typescript` package lacks the ArkTS AST extensions used by `src/` (for example `AnnotationDeclaration`, `isAnnotationDeclaration`, and `getAnnotationsFromIllegalDecorators`) and the build fails. Verify the installed package:

  ```sh
  node -p "require('./node_modules/typescript/package.json').name + '@' + require('./node_modules/typescript/package.json').version"
  ```

  The result must name `ohos-typescript`. The local verification for this guide used `ohos-typescript@4.9.5-r11`; a checkout's own `third_party/typescript` remains the source of truth.
- npm dependencies for the engine and for the test runner. `npm run pre_run_test` runs `npm install` inside `test/`; with newer npm versions it can rewrite the tracked `test/package-lock.json`. Check `git status --short` after the first install and discard unrelated lockfile churn.

```sh
npm install
npm run pre_run_test
npm run build
```

`npm run build` removes `lib/*` and compiles `src/` to `lib/`. The grammar and combination runners execute `node lib/cli/SecHarmony.js`, so a successful current build is a prerequisite for both. Verify the build with exit code 0 and the presence of `lib/cli/SecHarmony.js`.

The test runners generate `test/local/` and may create `keptNames.json` in the `arkguard/` directory. The unit tests also write runtime artifacts under `test/ut/utils/` and `test/testData/` (for example generated white lists, caches, and transformed files). These are local outputs; check `git status --short` after a run, keep the tracked fixtures, and do not commit generated files or use them as source expectations.

## Engine Unit Tests

**Working directory**　`arkguard/`

**Execution**

```sh
npm run test:ut
```

The package script invokes Mocha over all `test/ut/**/*.spec.ts` files. The glob is quoted so Mocha expands it and includes the top-level `test/ut/NameGenerator.spec.ts`.

For a focused run, pass the concrete spec file (and optionally a real Mocha grep):

```sh
node --expose-gc ./node_modules/mocha/bin/mocha.js --require ts-node/register --timeout=10000 ./test/ut/<path>/<name>.spec.ts
node --expose-gc ./node_modules/mocha/bin/mocha.js --require ts-node/register --timeout=10000 --grep "<case-name-pattern>" ./test/ut/<path>/<name>.spec.ts
```

**Case selection**　Use the full unit suite for any production source, configuration, or build change under `arkguard/`. For a test-only change, run the changed spec and its neighbouring spec in the same directory, and confirm the file was actually selected.

**Pass criteria**　Mocha must exit with status 0 and report a non-zero passing count with no failures. If it reports `0 passing` (for example because a grep selected no tests), that is a failed selection, not a pass. Confirm the reported passing count matches the selected specs. The verified baseline for this checkout was 34 spec files and `912 passing`, with no failures, when run with Node 20.20.2 and ohos-typescript 4.9.5-r11. A suite count below the registered spec count, an all-skipped run, or a zero-test grep is incomplete and must be recorded as failed or blocked.

If `npm run test:ut` or the direct command is started with Node 26 and fails in the Mocha/yargs startup path, treat it as an environment failure and rerun with a compatible Node version; do not modify expectations to work around it.

## Grammar Regression

**Working directory**　`arkguard/`

**Prerequisites**　The build from [Build and Prerequisites](#build-and-prerequisites) must be current. `test/grammar/` contains the inputs and `*_expected.txt` expectations; `test/grammar/obfConfig.json` is the default configuration, and subdirectories may provide their own `obfConfig.json`.

**Execution**

```sh
python3 scripts/grammar_test.py
```

`--test-filter <substring>` exists for focused diagnosis. It filters the generated files used by the Node-execution and content-comparison stages, but the obfuscation stage still runs all discovered grammar tasks. Use the unfiltered command for submission validation; do not treat a filtered summary as complete grammar coverage.

**Pass criteria**　The script must exit with status 0 and its summary must report `failed: 0` in all three stages, with non-zero totals:

- `obfuscation passed: N/N failed: 0`
- `run with node passed: N/N failed: 0`
- `content compare passed: N/N failed: 0`

The verified baseline for this checkout was `98/98`, `494/494`, and `342/342`. A zero total, a missing comparison file, or an unexecuted case is not a pass. The runner prints failed case paths and content diffs; expected files may be changed only after confirming the intended behavior change and reviewing the diff.

**Parallelism caveat**　On a 48-core host the default thread pool (`os.cpu_count()`) intermittently terminated `run with node` child processes with return code `-5`; the same inputs passed completely with a smaller pool. If this symptom appears, rerun with reduced concurrency, for example:

```sh
python3 -c "import sys; sys.path.insert(0, 'scripts'); import grammar_test as g; g.POOL_THREAD_COUNT = 2; sys.exit(g.main())"
```

Record the full summary and the concurrency used. A summary with any failed stage is a failed check, regardless of whether a rerun later passes.

## Option-Combination Regression

**Working directory**　`arkguard/`

**Prerequisites**　Current build from [Build and Prerequisites](#build-and-prerequisites). The option matrix is defined by `scripts/combination_config.json`; inputs are under `test/combinations/`, and expectations are under `test/combinations_expect/`. Generated outputs go to `test/local/combinations/`, temporary configs to `test/local/temp_configs/`, and the runner removes the combinations output directory only when no stage has failed.

**Execution**

```sh
npm run test:combinations
```

This runner has no suite selector beyond the inherited `--test-filter`; that filter does not restrict the obfuscation tasks, so run the complete command for submission validation.

**Pass criteria**　For every configured group, the printed summary must report non-zero totals and `failed: 0` for all three stages (`obfuscation`, `run with node`, and `content compare`). The verified baseline for this checkout was `864/864`, `1520/1520`, and `1856/1856` (25 configured group outputs, with 16 or 32 option combinations per group). Do not rely on the process exit status alone: in the current checkout `scripts/combination_test.py` prints the summary and removes its output directory but does not return `runner.returncode()` from `main()`, so a failed comparison can still exit 0. Inspect the final summary and every failed-case line, and record the group counts and three stage totals. On failure, keep `test/local/combinations/` and the printed diffs for diagnosis.

**Parallelism caveat**　The same high-concurrency child-process issue seen in the grammar suite can appear in the `run with node` stage (observed as return code `-5` or `-11` on isolated files that pass when rerun alone). A rerun with `POOL_THREAD_COUNT=2` completed with the baseline above; record the concurrency and do not accept a failed stage as passed.

## Benchmarks

**Working directory**　`arkguard/`

Benchmarks are on-demand performance checks, not part of the submission gate.

```sh
npm run benchmark
```

Record the Node/TypeScript versions, machine, and the printed benchmark summary (ops/sec and variance). There are no fixed pass/fail thresholds; a benchmark run must exit normally, but its numbers are not a functional regression verdict.

## Cross-Repository ACE Consumer Verification

ArkGuard is consumed by `developtools/ace_ets2bundle/compiler` (in this workspace the checkout is the sibling `developtools_ace_ets2bundle/compiler`). The consumer tests are owned by that repository and are required when a change affects ACE-facing configuration, option merging, obfuscation output, name cache, file-name/source-map results, API whitelists, or the packaged ArkGuard artifact. Use the consumer repository's own `AGENTS.md` for its full current commands and traps.

**External repository and preparation**　Use the `compiler/` directory of the sibling `developtools/ace_ets2bundle` checkout. Install its dependencies with `npm install`; for the interop variant follow its `AGENTS.md` and run its local package install scripts (`./script/install_declgen.sh`, `./script/install_arkguard.sh`) before the interop suite. A missing checkout, dependency, SDK interface tree, or install script means this item is blocked; record the missing prerequisite instead of substituting an ArkGuard engine result.

**Relevant consumer tests**　`test/ark_compiler_ut/common/ob_config_resolver.test.ts`, `test/ark_compiler_ut/common/process_ark_config.test.ts`, and `test/ark_compiler_ut/interop/process_obfucation_config.test.ts` (the on-disk filename contains the `obfucation` typo).

**Execution** (from the consumer `compiler/` directory)

```sh
npm run arkTest            # non-interop compiler unit tests
npm run interopArkTest     # interop compiler unit tests, including process_obfucation_config.test.ts
```

**Pass criteria**　Both commands exit 0 and their Mocha output reports no failing tests; record the actual executed test counts and which relevant test files ran. Do not claim the consumer check from an ArkGuard engine run alone.

**Release end-to-end check**　Changes that affect Release HAP/HAR obfuscation behavior also need a Release build with obfuscation enabled, followed by inspection of `nameCache.json`, `keptNames.json`, obfuscated sources, and source maps under `obfuscationCacheDir`. The exact product/device build entry is not defined in this repository; obtain it from the Release owner and record it as a separate check. Until that environment is provided, report this item as blocked rather than passed.

## Reporting Results

For every executed or blocked item, record the working directory, command, tool versions, selected cases/scope, exit status, reported counts, and artifact/log paths. Note whether the result is a build, an engine test, a consumer test, or a blocked environment check. Do not report a partial run, a zero-case selection, or a blocked item as passed.
