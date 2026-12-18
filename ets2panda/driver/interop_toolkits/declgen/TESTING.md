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
- Plain jest suites never execute this package's own `dist/` (ts-jest compiles via `tsconfig.test.json`); `test:spec` builds it in its own script.

**Execution**

```sh
npm test                     # test:ut + test:dynamic + test:static
npm run test:ut              # jest test/ut (4 suites)
npm run test:dynamic         # jest test/dynamic/ut (8 suites) + cookbook (build:cookbook runs automatically)
npm run test:static          # jest test/static/ut (4 suites)
```

**Case selection**　Run the whole gate for any change under `driver/interop_toolkits/declgen/**` (and for `common/**` / `dependency-resolver/**` changes after rebuilding their `dist/` — declgen is the consumer gate). Single suite: `npx jest test/ut` (positional path filter). Cookbook runs three tagged suites (`ts_source`, `dts_declarations`, `package_source`); `dets_output/`, `json_storage/`, `options/` are fixtures, not suites.

**Pass criteria**　`npm test` chain exit code 0 with all three stages green; the cookbook prints its own summary (`Total / Passed / Failed / Errors`). Zero workspace side effects by design (outputs go to `/tmp`) — no fixture restore needed. Verified baseline (2026-12): 16 jest suites / 111 tests + 194 cookbook cases, all passed, exit 0.

## On-demand (not part of the gate)

`npm run test:spec` (full spec chain: build + spec-kit + jest test/spec), `npm run test:spec-kit`, `npm run lint`, `npm run format:check` — see [AGENTS.md](AGENTS.md#1-commands).
