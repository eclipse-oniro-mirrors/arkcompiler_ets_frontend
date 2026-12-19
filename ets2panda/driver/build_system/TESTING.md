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

# build_system Testing

Selection rules: [AGENTS.md §1](AGENTS.md#1-commands) — mandatory gates are `npm run ut_test` and the e2e line (`npm run build` → `source ./env.sh && npm run actual_test` → `git checkout -- test/e2e`); every other command there is on-demand.

## ut_test (jest whitelist, 22 suites)

**Working directory**　`ets2panda/driver/build_system/`

**Prerequisites**　`npm install` once (pulls `@es2panda/bindings` via `file:../../bindings`); Node >= 14. No mock_sdk toolchain, no environment variables, no prior `npm run build` — ts-jest compiles via `tsconfig.test.json`.

**Execution**

```sh
npm run ut_test                          # all 22 whitelist suites
npx jest test/ut/<suiteDir>             # single suite (must be inside the jest.config.js whitelist)
npx jest test/ut/loggerTest -t "<case>" # single case
```

**Case selection**　The `jest.config.js` `testMatch` whitelist is the authoritative scope of this gate (maintainer decision; the non-whitelisted files under `test/ut` are intentionally excluded — whitelist mechanics and traps: [AGENTS.md §2](AGENTS.md#2-jest-traps)). Run the whole gate for any change under `driver/build_system/**`.

**Pass criteria**　jest exit code 0 and `Test Suites: 22 passed, 22 total`. A suite count below 22 means silent skipping — investigate before treating the run as passed. Verified baseline (2026-12, docs/update-agent-test-gates branch): 22/22 suites, 471 passed + 1 skipped (472 total), exit 0.

## e2e line (actual_test aggregate, ~40 demos)

**Working directory**　`ets2panda/driver/build_system/`

**Prerequisites**
- `npm run build` (clean + tsc → `dist/`) — always first.
- mock_sdk toolchain assembled: `test/mock_sdk/build-tools/ets2panda` three-level symlink (one-time setup: AGENTS.md §3.1).
- Environment variables: `source ./env.sh` (`absolute_path_to_build_system`, `absolute_path_to_stdlib`, `BUILD_DIR`, `BINDINGS_PATH` — AGENTS.md §3.3).
- C++ toolchain fresh: configure recipe (CMake + `ninja ark_link public dependency_analyzer etsstdlib`) and the four-layer freshness matrix live in [AGENTS.md §3.1–§3.2](AGENTS.md#3-e2e-tests). Verified trap: a stale `dependency_analyzer` binary or a poisoned demo-local dependency graph (`test/e2e/IncrementDynamicDemo/dist/cache/dep_analyzer/dependency.json` written by an older binary) fails `IncrementCompileTest3` — recovery: rebuild the toolchain, re-assemble `build-tools/`, then `rm -rf test/e2e/IncrementDynamicDemo/dist` and re-run (CI's fresh checkout is unaffected).

**Execution**

```sh
npm run build
source ./env.sh && npm run actual_test
git checkout -- test/e2e        # mandatory after every aggregate run (IncrementCompileTest1/2/3 sed-mutate fixtures)
```

Single demo: `source ./env.sh && node ./dist/entry.js test/e2e/<demo>/build_config.json`.

**Case selection**　The aggregate is the gate; per-path case selection is not used (any change under `driver/build_system/**` runs the full line). `demo_entry1.2_hsp1.1` is a known-failing demo excluded from the aggregate — never use `npm run build_system_Etest` as a health check (AGENTS.md §3.5).

**Pass criteria**　Aggregate `&&` chain exit code 0. Cached demo states may print `Nothing to compile. Exiting...` and still exit 0 — acceptable, but record it. Verified baseline (2026-12, docs/update-agent-test-gates branch, toolchain rebuilt from that branch): exit 0 with all items green, including `IncrementCompileTest3` (this branch's strategy sed-mutates `dynhar/index.ets`, unlike the older `dynhar2` mutation), `obfuscation_config_test`, and `demo_mock_src_1..6`.
