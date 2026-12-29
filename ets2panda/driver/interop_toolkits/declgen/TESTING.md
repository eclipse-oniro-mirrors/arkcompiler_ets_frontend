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

# declgen Testing

Selection rules: [AGENTS.md §1](AGENTS.md#1-commands) — the mandatory gate is `npm test` (ut + dynamic + static); `test:spec`, `test:spec-kit`, `lint`, and `format:check` are on-demand.

## npm test (mandatory gate)

**Working directory**　`ets2panda/driver/interop_toolkits/declgen/`

**Prerequisites**

- Node.js 18+; `npm install` (postinstall builds the OpenHarmony TypeScript fork; the local `.npmrc` sets `legacy-peer-deps=true` — without it a fresh install fails ERESOLVE, so keep the file with the checkout).
- Sibling `dist/` freshness: rebuild `../common`, `../dependency-resolver`, `../../../bindings` whenever their `src/` is newer than their `dist/` (build order and one-shot checks: AGENTS.md §2–§3). A stale sibling `dist/` breaks the jest compile itself (TS2551-style errors).
- Jest uses `tsconfig.test.json`. Real worker tests also execute compiled JavaScript under `lib/`. The `test:ut`, `test:src` and `test:legacy` scripts run the build first; build once before invoking Jest directly. Do not run concurrent builds because each cleans `lib/` and `dist/`.

**Execution**

```sh
npm test                     # test:ut + test:dynamic + test:static
npm run test:ut              # application and Hvigor suites, excluding the two engine groups
npm run test:dynamic         # dynamic engine Jest suites + Cookbook
npm run test:static          # static engine Jest suites, including the libarkts loader
```

**Case selection**　Run the whole gate for any change under `driver/interop_toolkits/declgen/**` (and for `common/**` / `dependency-resolver/**` changes after rebuilding their `dist/` — declgen is the consumer gate). Cookbook runs three tagged suites (`ts_source`, `dts_declarations`, `package_source`); `dets_output/`, `json_storage/`, `options/` are fixtures, not suites.

**Pass criteria**　`npm test` exits 0 with all three stages green. Each Jest suite under `test/src/` and `test/legacy/` runs once. Check the Cookbook summary (`Total / Passed / Failed / Errors`) separately.

## Selecting and placing tests

Organize tests by the implementation they exercise, not by the entry point
that originally introduced the code. Keep integration tests with the module
whose behavior they verify. Put shared fixtures at the nearest common parent.

| Subject | Location |
| --- | --- |
| Hvigor entry, utilities and frozen pipeline stages | [test/legacy/](test/legacy/) and [runner/stages/](test/legacy/runner/stages/) |
| CLI parsing, presentation and command integration | [test/src/entrypoints/cli/](test/src/entrypoints/cli/) |
| Domain rules | [test/src/abilities/](test/src/abilities/) under the matching ability |
| Add, Clean and multi-stage Generate behavior | [test/src/workflows/](test/src/workflows/) |
| Storage, sessions, timing and worker pools | [test/src/infrastructure/](test/src/infrastructure/) |
| Diagnostic transport and logging | [test/src/diagnostics/](test/src/diagnostics/) and [test/src/logger/](test/src/logger/) |
| Engines shared by both entry points | [test/src/engines/](test/src/engines/) under `dynamic/` or `static/` |

```sh
npm run test:src             # all src Jest suites, including both engines
npm run test:legacy          # Hvigor-specific Jest suites only
npx jest --runTestsByPath test/src/workflows/clean.test.ts
npx jest --runTestsByPath test/legacy/runner/stages/computeInteropClosure.test.ts
```

These are focused alternatives, not extra stages of `npm test`. The Cookbook
framework and inputs stay in `test/dynamic/`; the independent spec suite
stays in `test/spec/`. Neither is selected by the two source-tree filters.

## On-demand (not part of the gate)

`npm run test:spec` (full spec chain: build + spec-kit + jest test/spec), `npm run test:spec-kit`, `npm run lint`, `npm run format:check` — see [AGENTS.md](AGENTS.md#1-commands).
