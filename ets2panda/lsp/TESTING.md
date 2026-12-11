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


# LSP Testing Guide

Follow the [module verification rules](AGENTS.md#8-test) to select the checks.

## Native GTest

**Working directory**　Run source lookups from the repository root and build/run
commands from the configured static CMake/Ninja output.

**Prerequisites**　Use a complete OpenHarmony source checkout on Ubuntu.
Follow the
[runtime_core static build README](https://gitcode.com/openharmony/arkcompiler_runtime_core/blob/master/static_core/README.md)
for host setup and dependencies. In a local checkout, see
`arkcompiler/runtime_core/static_core/README.md`.
For an existing output directory, follow the
[static build output check](../../docs/knowledge/Build_Environment.md#3-static-build-output-check)
and confirm it uses Ninja. Apply the
[static frontend test prerequisites](../TESTING.md#environment-and-build).
GTest registration requires both `PANDA_WITH_TESTS` and
`PANDA_REGRESSION_TESTS`. If the selected LSP target is unavailable in the
configured Ninja graph, record the check as `Blocked`.
[LSP test registration](../test/unit/lsp/CMakeLists.txt) returns early in
ASan or TSan builds.

### Configure a static build from source

On Ubuntu 22.04, set `STATIC_TOOLCHAIN_FILE` to the `CMAKE_TOOLCHAIN_FILE`
value in the [shared static build recipe](../../docs/knowledge/Build_Environment.md#5-producing-the-static-build-directory-c-toolchain-recipe).
Then run these steps from the `arkcompiler/ets_frontend` repository root to
connect the static build to the frontend sources under review and configure the
test targets.

```bash
set -eu
: "${STATIC_TOOLCHAIN_FILE:?Set the toolchain file from the shared static build recipe}"
frontend_root="$(pwd -P)"
test -f "$frontend_root/ets2panda/CMakeLists.txt"
cd ../runtime_core/static_core
test -f "$STATIC_TOOLCHAIN_FILE"

if [ ! -e tools/es2panda ] && [ ! -L tools/es2panda ]; then
  (cd tools && ln -s ../../../ets_frontend/ets2panda es2panda)
fi
if [ "$(realpath tools/es2panda)" != "$frontend_root/ets2panda" ]; then
  echo "tools/es2panda must resolve to $frontend_root/ets2panda" >&2
  exit 1
fi

cmake -S . -B out -G Ninja \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_TOOLCHAIN_FILE="$STATIC_TOOLCHAIN_FILE" \
  -DPANDA_WITH_TESTS=ON
export STATIC_BUILD_DIR="$(pwd -P)/out"
cd "$frontend_root"
```

### Selecting and running cases

1. Find the affected public API or behavior. Look at callers in `lsp/src/api.cpp` and
   `bindings/native/src/lsp.cpp`, and note the entry point, diagnostics, range or
   project state affected by the change.
2. Search `ets2panda/test/unit/lsp/` for that API and scenario. For code fixes,
   search by diagnostic ID and fix ID as well. Read the matching tests and
   fixtures to identify the affected assertions.
3. Look up each selected source under `CPP_SOURCES` in
   [CMakeLists.txt](../test/unit/lsp/CMakeLists.txt). Use the first argument of
   `ets2panda_add_gtest` as the Ninja target. Build `etsstdlib` along with the
   selected targets to generate `plugins/ets/etsstdlib.abc` before running
   GTest. Use the fixture and case from
   `TEST_F` or `TEST` as the filter, or omit the filter to run that target in
   full. For parameterized cases, use the names emitted by `--gtest_list_tests`.
   Run every target that covers the changed behavior. If the lookup yields no
   case, record the coverage gap and follow the static frontend rule on tests
   for behavior changes.

For example, a change to cross-file definition lookup for an imported symbol in
[`get_definition_at_position.cpp`](src/get_definition_at_position.cpp)
reaches `GetDefinitionAtPosition`. Search by API, then map the matching
file and fixture to the registered target and case:

```bash
rg -n 'GetDefinitionAtPosition' ets2panda/test/unit/lsp
rg -n -B 1 'get_definition_at_position_test\.cpp' ets2panda/test/unit/lsp/CMakeLists.txt
```

```bash
(
  set -eu
  cd "${STATIC_BUILD_DIR:?Set the absolute static build directory}"
  test -f CMakeCache.txt
  ninja etsstdlib lsp_get_definition_at_position_test
  test -s plugins/ets/etsstdlib.abc
  test -x bin-gtests/lsp_get_definition_at_position_test
  ./bin-gtests/lsp_get_definition_at_position_test \
    --gtest_filter=LspGetDefTests.GetDefinitionAtPosition1
)
```

**Pass criteria**　The build and test command exit successfully and GTest reports
that the intended cases ran and passed. Inspect both `[ RUN ]` and
`[ PASSED ]`. A zero match, a disabled case, or a skipped required case leaves
that scenario unverified. Report an unavailable target, standard library, or
build dependency as blocked.

## GN Build Check

**Working directory**　The configured OpenHarmony checkout and product output.

**Prerequisites**　Validate `OH_ROOT` using [the source-root check](../../docs/knowledge/Build_Environment.md#1-source-root-check).
Set `LSP_GN_OUT` to the absolute output directory for the relevant product and
toolchain, with the generated Ninja files and `lsp_build_enable = true`.
Use the GN and Ninja binaries supplied by that checkout.

```bash
(
  set -eu
  cd "${OH_ROOT:?Set the OpenHarmony checkout root}"
  : "${LSP_GN_OUT:?Set the configured GN product output directory}"
  lsp_label=//arkcompiler/ets_frontend/ets2panda/lsp:libes2panda_lsp
  gn desc "$LSP_GN_OUT" "$lsp_label" outputs
  ninja -C "$LSP_GN_OUT" arkcompiler/ets_frontend/ets2panda/lsp:libes2panda_lsp
)
```

**Pass criteria**　The build compiles and links the changed target and produces
the library reported by `gn desc`. For a product with an explicit toolchain
suffix, use its label and corresponding Ninja target in the generated graph.
Run the relevant host GTests for behavior coverage.

## Bindings Native Build

For changes under `ets2panda/bindings/native/` or to
`ets2panda/bindings/CMakeLists.txt`, compile and link the native addon
independently of the bindings Jest checks. Use the Linux host static CMake/Ninja
output for the review checkout. Validate `STATIC_BUILD_DIR` using
[Build and Test Path Variables](../../docs/knowledge/Build_Environment.md#3-static-build-output-check).
The [native CMake rules](../bindings/native/CMakeLists.txt) define the
`public` target and its Node API headers. This build check can run without
the SDK fixture required by E2E. For Windows-only inputs such as
`win-dynamic-node.cpp`, use the corresponding Windows-target configuration
or record that portion as `Blocked`.

```bash
(
  set -eu
  cd "${STATIC_BUILD_DIR:?Set the absolute static build directory}"
  test -f CMakeCache.txt
  ninja -v public
  test -s lib/bindings/public.node
)
```

**Pass criteria**　Keep the build log showing the affected objects compiled
and linked into `lib/bindings/public.node` for the review checkout. A no-op
build and an existing addon alone do not establish that coverage. Record
unavailable host build prerequisites as `Blocked`.

### Bindings GN Build

For a diff in [`ets2panda/bindings/BUILD.gn`](../bindings/BUILD.gn), use
the configured OpenHarmony SDK build graph for the affected host toolchain.
Validate `OH_ROOT` and `LSP_GN_OUT` as in [GN Build Check](#gn-build-check).
Inspect the outputs for both native targets from that checkout:

```bash
gn desc "$LSP_GN_OUT" //arkcompiler/ets_frontend/ets2panda/bindings:public outputs
gn desc "$LSP_GN_OUT" //arkcompiler/ets_frontend/ets2panda/bindings:ts_bindings outputs
ninja -C "$LSP_GN_OUT" -t targets all | rg '(^|/)(public|ts_bindings)\.node:'
```

If the SDK uses explicit host-toolchain labels, supply those labels to
`gn desc`. Use the corresponding Ninja output paths relative to
`LSP_GN_OUT` as the targets in this command:

```bash
ninja -C "${LSP_GN_OUT:?Set the configured GN output directory}" -v \
  "${LSP_GN_PUBLIC_TARGET:?Set the resolved public addon target}" \
  "${LSP_GN_TS_BINDINGS_TARGET:?Set the resolved ts_bindings addon target}"
```

**Pass criteria**　Compile and link the two addons, and verify their output
paths against the selected graph. If the product graph, GN, or SDK toolchain
is unavailable, record the GN check as `Blocked`.

## Bindings Unit Tests

**Working directory**　`ets2panda/bindings/`.

**Prerequisites**　Node.js and the [package's dev dependencies](../bindings/package.json).
Install with `npm ci` if dependencies are absent and the lockfile matches.
The two focused suites below exercise TS code and mocks without an SDK. For
other unit cases, check their imports and fixtures for SDK requirements before
using the package-wide `npm run ut_test` entry point.

```bash
npm run test:build &&
  ./node_modules/.bin/jest --runInBand --runTestsByPath \
    dist-test/test/ut/textPositionUtilsTest.js \
    dist-test/test/ut/lspHelperDynamicDeclRefreshTest.js
```

Select the matching source in [`test/ut`](../bindings/test/ut) and use the
emitted `dist-test/test/ut/<source-basename>.js` path. For example,
`lsp_helper.ts` dynamic-declaration refresh behavior is covered by
`lspHelperDynamicDeclRefreshTest.ts`. The config generators have corresponding
`generateArkTSConfigTest.ts` and `generateBuildConfigTest.ts` suites. Use the
E2E route for cases that exercise native results. The package-wide unit test
entry point is `npm run ut_test`.

For a change under `test/ut/mock_hap/`, search the unit test sources for the
fixture project directory name to identify the consuming suite.

**Pass criteria**　TypeScript compilation and Jest exit successfully. Jest must
report that the requested suites and required cases ran, with zero failures.

## Bindings E2E

**Working directory**　`ets2panda/bindings/`.

**Prerequisites**　A compatible OpenHarmony SDK is required. Use the
[SDK fixture setup](../bindings/test/README.md) to prepare `test/ets/static`.
Selected dynamic interop cases also need declarations under
`test/ets/dynamic/build-tools/interop`, or the fixture path specified by the
suite. Selected UI cases need matching plugins and SDK declarations. See the
[fixture defaults and overrides](../bindings/test/utils.ts). Record the SDK
build identifier and Node version. Install the package dependencies as for the
unit tests.

If the SDK, a required artifact, or a selected suite's declarations or plugins
are unavailable, stop before running Jest and record the check as `Blocked`,
including the missing path and affected suite. Keep
`lsp_bindings_e2e` in the plan when selected by the diff.

For a native LSP change, use an SDK produced from the review checkout. The
[GN LSP package group](BUILD.gn) with `bindings_build_enable = true` depends
on the SDK public library and the two bindings targets. The SDK layout must
supply `build-tools/bindings/public.node`, the compiler in
`build-tools/ets2panda/bin`, and `build-tools/ets2panda/lib/libes2panda_public.so`
on Linux. The addon resolves both `es2panda_GetImpl` and `GetImpl` via the
[public library loader](../bindings/native/src/common.cpp) and
[LSP bridge](../bindings/native/include/lsp.h). The standalone CMake layout
splits those entry points across `libes2panda-public.so` and `libes2panda_lsp.so`.
Use the combined SDK library for this E2E route.

### SDK preflight

Stage the matching SDK under `test/ets/static`. Run this check from
`ets2panda/bindings/` before running either bindings runner:

```bash
(
  set -euo pipefail
  sdk_root="$PWD/test/ets/static"
  sdk_tools="$sdk_root/build-tools"
  sdk_lib="$sdk_tools/ets2panda/lib"
  sdk_public="$sdk_lib/libes2panda_public.so"
  if [ ! -d "$sdk_root" ]; then
    echo "BLOCKED: missing bindings SDK at $sdk_root" >&2
    exit 1
  fi
  for sdk_file in "$sdk_tools/bindings/public.node" "$sdk_public"; do
    if [ ! -r "$sdk_file" ]; then
      echo "BLOCKED: missing or unreadable SDK file $sdk_file" >&2
      exit 1
    fi
  done
  if [ ! -x "$sdk_tools/ets2panda/bin/es2panda" ]; then
    echo "BLOCKED: SDK compiler unavailable at $sdk_tools/ets2panda/bin/es2panda" >&2
    exit 1
  fi
  for sdk_module in std escompat arkruntime; do
    sdk_dir="$sdk_lib/stdlib/$sdk_module"
    if [ ! -d "$sdk_dir" ] || [ ! -r "$sdk_dir" ] || [ ! -x "$sdk_dir" ]; then
      echo "BLOCKED: missing or inaccessible SDK declarations at $sdk_dir" >&2
      exit 1
    fi
  done
  if ! nm -D --defined-only "$sdk_public" |
    awk '$NF == "GetImpl" { lsp = 1 } $NF == "es2panda_GetImpl" { api = 1 }
         END { exit !(lsp && api) }'; then
    echo "BLOCKED: cannot verify both API exports in $sdk_public" >&2
    exit 1
  fi
)
```

Check any additional resources used by the selected cases before running:

- The full `getDefinitionAtPositionTest.ts` suite and the expected-results
  runner both include a standard-library definition case that expects
  `taskpool.ats`. Run the readability check shown in the
  [expected-results command](#expected-results-runner) before running the
  full Jest suite. An SDK that supplies only `taskpool.ets` blocks this case.
- For a UI suite, read the plugin list passed to `getLsp` or
  `getMultiModuleLsp`. `getLspWithUi` uses `UI_PLUGIN_LIST` from
  [the test helper](../bindings/test/utils.ts). Check that Node resolves each
  plugin entry, for example
  `node -p 'require.resolve("./test/ets/static/build-tools/ui-plugins/lib/ui-plugins/index")'`.
  Check the suite's imported SDK declarations under `test/ets/static`.
- For dynamic interop cases, inspect the test's path overrides and the fixture's
  imports. Locate the corresponding declaration files under the resolved
  interop root and check that each required file is readable. The default
  comes from `DEFAULT_PATH_CONFIG.interopApiPath` in
  [the test helper](../bindings/test/utils.ts).

After the preflight and any case-specific checks pass, run the selected suite.
The example pins the addon, compiler and libraries to the fixture that was
checked. Verify SDK provenance against the review checkout before treating
the result as native change coverage.

```bash
(
  set -eu
  sdk_tools="$PWD/test/ets/static/build-tools"
  unset PANDA_SDK_PATH
  export BINDINGS_PATH="$sdk_tools/bindings"
  export PANDA_LIB_PATH="$sdk_tools/ets2panda/lib"
  export PANDA_BIN_PATH="$sdk_tools/ets2panda/bin"
  npm run test:build
  ./node_modules/.bin/jest --runInBand --runTestsByPath \
    dist-test/test/e2e/getDefinitionAtPositionTest.js \
    --testNamePattern='getDefinitionAtPosition_000$'
)
```

Locate the changed public method in `bindings/src/lsp/lsp_helper.ts` or the
native bridge. Search for the method call in [`test/e2e`](../bindings/test/e2e)
and use the emitted JavaScript path. For definition lookup the example above
uses `getDefinitionAtPositionTest.ts`. For index/context changes, look at
`lspHelperReverseDepsCacheTest.ts`, `moduleSwitchPrepareTest.ts`,
`idleContextRecycleTest.ts`, and the relevant cross-module suite. For a specific
case add Jest's `--testNamePattern` with the test name from the source. The
example selects an imported-symbol lookup that matches the
[GTest example](#selecting-and-running-cases). To run the full suite after
checking its additional requirements, remove the filter.
`npm test` runs all E2E Jest suites.

**Pass criteria**　Check that the expected suite and cases executed, all required
assertions passed, and Jest exited zero. Record the resolved addon, compiler and
SDK paths. With `SKIP_UI_PLUGINS=true`, explicitly record any required cases
that remain unverified. Tests that cannot initialize because of missing or
incompatible SDK resources are blocked.

### Expected-results runner

For changes affecting [`cases.ts`](../bindings/test/cases.ts) or registered
outputs under [`expected/`](../bindings/test/expected), record the affected
runner method and variant IDs from `basicCases`. Verify the [SDK preflight](#sdk-preflight)
and any requirements specific to those cases before running this command from
`ets2panda/bindings/`. If required SDK resources are missing, record the check
as blocked.

```bash
(
  set -euo pipefail
  taskpool_decl=test/ets/static/build-tools/ets2panda/lib/stdlib/std/concurrency/taskpool.ats
  if [ ! -r "$taskpool_decl" ]; then
    echo "BLOCKED: missing or unreadable SDK file $taskpool_decl" >&2
    exit 1
  fi
  unset PANDA_SDK_PATH
  npm run test:build
  runner_log=$(mktemp)
  printf 'Bindings runner log: %s\n' "$runner_log"
  node dist-test/test/run_tests.js ./test 2>&1 | tee "$runner_log"
)
```

The runner uses the SDK under `test/ets/static/build-tools`. To exercise native
changes, stage a matching SDK in a disposable fixture first.

**Pass criteria**　Require exit code zero and both end markers,
`Finished test without ast cache` and `Finished test with ast cache`.
For each affected method, confirm the required variants are registered and
verify a `[<method>:<variant>] ✅ Passed` line in each phase. For example, for
variant 1, search the captured log for
`[getDefinitionAtPosition:1] ✅ Passed` and confirm that it occurs once before
each phase's end marker. Check both phases for a skip, a missing-method
message, or a failure affecting the required cases. A required case without
a pass line in either phase leaves the check incomplete even when the runner
exits zero.
`npm run test:update` writes expected results after intended output changes
have been reviewed.

### Selecting tests for shared fixtures

From the repository root, look up a changed fixture's basename in the Jest
suites and in the expected-results registry. For the shared definition fixture:

```bash
rg -n -F 'getDefinitionAtPosition2.ets' \
  ets2panda/bindings/test/e2e ets2panda/bindings/test/cases.ts
```

This file is used by `getDefinitionAtPositionTest.ts` and by variants 1 and 12
of the `getDefinitionAtPosition` runner method, so both checks apply. For
files loaded indirectly, search for the exact project name and follow
`getLsp`, `getMultiModuleLsp`, or the registry's module paths and imports
to the affected cases. Read the call site to confirm that the match names a
fixture project, since an API method can have the same name as a project.

Compare the lookup with `git ls-files ets2panda/bindings/test/testcases` and
the current diff. Check the pre-change registration when a fixture is
removed or moved. For changes under `test/expected/`, confirm the filename
is referenced by `expectedFilePath` in `basicCases`. If the consumers for
the changed file are still unclear, record the paths inspected and the
coverage gap in the verification results.

## LSP Benchmarks

**Working directory**　Build from the configured static output and invoke the
runner from the frontend repository root. These are on-demand performance checks.

**Prerequisites**　Configure the static test build with
`PANDA_WITH_TESTS=ON` and `ENABLE_LSP_BENCHMARK=ON`. CMake needs the
[`benchmark` library target](../test/unit/lsp/benchmark/CMakeLists.txt) and the
[project fixtures](../test/unit/lsp/benchmark/cases/project/README.md) via the
runtime checkout's `tools/es2panda` source path. The
[GN benchmark group](../test/unit/lsp/benchmark/BUILD.gn) is wired into the
frontend GN build through `lsp_benchmark_build_enable`.

```bash
ninja -C "${STATIC_BUILD_DIR:?Set the absolute static build directory}" \
  lsp_get_definition_at_position_perf &&
python3 ets2panda/test/unit/lsp/benchmark/scripts/run_lsp_benchmarks.py \
  --out-dir "$STATIC_BUILD_DIR" --benchmark get_definition_at_position
```

**Case selection and pass criteria**　Use the method's registered target in
[benchmark CMakeLists.txt](../test/unit/lsp/benchmark/src/CMakeLists.txt).
Use `--list` to enumerate built binaries, or forward a case filter after
`--`. Check that the expected benchmark rows were measured, the runner exited
zero, and it reports zero failed binaries. Listing a binary or its cases
only checks discovery. For a regression decision, compare equivalent workloads,
configuration and host against the baseline. A module-wide threshold remains
unconfirmed.
