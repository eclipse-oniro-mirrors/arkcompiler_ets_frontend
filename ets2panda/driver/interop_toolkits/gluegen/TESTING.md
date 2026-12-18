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

# gluegen Testing

Selection rules: [AGENTS.md §1](AGENTS.md#1-commands--typescript-wrapper) — mandatory gates are the TS wrapper `npm test` plus the native `gluegen_unit_tests` / `gluegen_e2e_tests` ninja targets (§2); `lint` and `format:check` are on-demand.

## npm test (TS wrapper, 9 jest suites)

**Working directory**　`ets2panda/driver/interop_toolkits/gluegen/`

**Prerequisites**　`npm install` (no `.npmrc`, no postinstall, plain `typescript@5.5.4` — unlike declgen); sibling `../common` `dist/` fresh (rebuild when `../common/src` is newer than `../common/dist/index.js` — AGENTS.md §3). `npm test` never executes this package's own `dist/`.

**Execution**

```sh
npm test                       # jest (test/ut only, via jest.config.js testMatch)
npx jest test/ut/<suite>.test.ts
```

**Pass criteria**　jest exit code 0 with the 9 `test/ut` suites passing. Verified baseline (2026-12, docs/update-agent-test-gates branch, sibling dists rebuilt): 9/9 suites, 82 tests, exit 0. `test/types/` is compile-time only and has no runner wired (AGENTS.md §7) — not part of this gate.

## Native unit tests (gtest)

**Working directory**　any; binary lives in the static_core build dir.

**Prerequisites**　A configured static_core CMake/Ninja build dir (recipe and freshness rules: [AGENTS.md](AGENTS.md) §2–§3). `ninja gluegen_unit_tests` only BUILDS the gtest binary — run it manually for results.

**Execution**

```sh
ninja -C $BUILD gluegen_unit_tests
LD_LIBRARY_PATH=$BUILD/lib $BUILD/bin-gtests/gluegen_unit_tests
```

**Pass criteria**　gtest `[ PASSED ]` summary with exit code 0.

## Native e2e (black-box)

**Execution**

```sh
ninja -C $BUILD gluegen_e2e_tests     # builds gluegen, then runs the suite
# or invoke the runner directly:
node test/native/e2e/runner/run-e2e.js --gluegen-binary <path> --default-arktsconfig <path> ...
```

**Pass criteria**　Runner summary `N/N gluegen e2e cases passed`. A syntax-error input is a normal terminal outcome (`{"status":"syntax-error"}`, exit 0), not a tool failure; negative cases must leave no partial `--output` behind. Verified note (2026-12): the local `$BUILD/bin/gluegen` predates commit `cb25b20cf` (long-path fix) — run the ninja targets (auto-rebuild) rather than the stale binary when the CLI itself is needed.
