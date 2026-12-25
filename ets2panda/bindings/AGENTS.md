# bindings Agent Guide

> Maintenance: When using an agent to modify code, any new code structure or functional feature must be reflected in this AGENTS.md in the same change.

## 1. Scope

Provides TypeScript wrappers and native Node bridges over the static public API, including editor-facing LSP wrappers.

All paths below are repository-relative. Use the repository `AGENTS.md` and `ets2panda/AGENTS.md` with this guide.

## 2. Code Map

| Path | Responsibility | Risk |
|---|---|---|
| `ets2panda/bindings/src/` | TS wrappers and declarations | High: compiler/consumer contract |
| `ets2panda/bindings/native/` | Native bridges and conversions | High: compiler/consumer contract |
| `ets2panda/bindings/src/lsp/` | LSP wrappers/cache lifecycle (incl. in-place cross-module `ArkTsConfig` switch via `_SwitchArkTsConfig`) | High: compiler/consumer contract |
| `ets2panda/bindings/test/` | Unit/e2e fixtures | High: compiler/consumer contract |
| `ets2panda/bindings/package.json` | Package scripts | High: compiler/consumer contract |
| `ets2panda/bindings/CMakeLists.txt` | Native build registration | High: compiler/consumer contract |

## 3. Knowledge Routing

| Task | Read first |
|---|---|
| Wrapper/native ownership | `docs/knowledge/ets2panda/Bindings_Knowledge_Base.md` |
| Underlying public contract | `docs/knowledge/ets2panda/Public_Knowledge_Base.md` |
| Editor API behavior | `docs/knowledge/ets2panda/LSP_Knowledge_Base.md` |

## 4. Constraints

### 4.1 Do not

- Do not hide compiler or public API semantic failures in a TS wrapper.
- Keep native exports, TS declarations, argument order/width, return structures, and encoding synchronized.
- Preserve context/pointer ownership and resource destruction order.
- Do not hand-edit compiled `dist`, generated bindings, or installed dependencies.
- Use existing LSP context/cache lifecycle; do not create hidden per-feature contexts.
- Add native sources to the applicable GN and CMake build lists.
- Inspect structural JSON differences before changing expectations.

### 4.2 Ask before

Follow repository approval gates for public/binding interfaces, serialized formats, dependencies, and legacy compatibility. Notify the user before changes that may alter emitted bytecode.

## 5. Build and Verification

Apply all matching rows from the repository's review diff. Paths in this
table are relative to `ets2panda/bindings/`.

| Change | Required verification before submission |
| --- | --- |
| Implementation under `src/` or `native/`, the package manifest or lockfile, the CMake or GN entry, `build_bindings.py`, `diagnostics.py`, `jest.config.js`, `tsconfig.json`, or `test/tsconfig.json` | Related [bindings unit tests](../lsp/TESTING.md#bindings-unit-tests) and [bindings E2E](../lsp/TESTING.md#bindings-e2e). |
| `native/` or `CMakeLists.txt`, including affected bindings wiring in shared CMake files | Also [compile and link the host addon](../lsp/TESTING.md#bindings-native-build). |
| `BUILD.gn` or shared GN wiring that changes bindings addon targets | Also [compile and link the bindings GN targets](../lsp/TESTING.md#bindings-gn-build). |
| `test/ut/` sources or mock fixtures | Affected [bindings unit tests](../lsp/TESTING.md#bindings-unit-tests). |
| `test/e2e/` suite sources, `test/utils.ts`, `test/BUILD.gn`, `test/prepare.sh`, `test/prepare.ps1`, or `test/run_bindings.sh` | Affected [bindings E2E](../lsp/TESTING.md#bindings-e2e). Follow the affected build graph rule if the diff also changes native targets. |
| `test/cases.ts`, `test/run_tests.ts`, or an output under `test/expected/` registered in `basicCases` | [Expected-results comparisons](../lsp/TESTING.md#expected-results-runner) in both cache modes. Also select these comparisons for compilation changes that affect the runner or its emitted JavaScript. |
| `test/testcases/` fixtures | Identify their actual consumers from [shared fixture lookup](../lsp/TESTING.md#selecting-tests-for-shared-fixtures). Run the relevant [E2E](../lsp/TESTING.md#bindings-e2e) or [expected-results](../lsp/TESTING.md#expected-results-runner) checks. Run both for a shared fixture. If ownership remains uncertain, record the gap with the references checked. |

Merge the [C++ LSP rules](../lsp/AGENTS.md#8-test) when the diff also affects
that module. Record SDK-dependent checks as `Blocked` when the required SDK
or resource is unavailable. The host addon build remains required for an
affected native path. Check empty and multiple results, ranges and paths,
lifetimes, and cross-file cache behavior. Compare intended results before
running expectation update scripts.

Full bindings regression triggers, additional product and toolchain
variants, and a dedicated validation entry for the Python diagnostics CLI
await maintainer confirmation.

A change is done only when intended behavior is implemented, the diff is scoped, relevant checks have run or their absence is explicit, and compatibility/consumer risks are reported. Never describe source inspection or a build-only check as passing runtime tests.
