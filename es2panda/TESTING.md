# es2panda Testing

Suite-level entry for testing the dynamic JS/TS frontend (`es2abc`). This document records how to run each suite, how to select the cases affected by a change, and how to judge results. What lives where:

- Test selection rules (which change requires which coverage) and full-regression scope: `AGENTS.md` section 7.
- Complete ordered regression procedure and prerequisites for the full dynamic route: `../docs/knowledge/ES2Panda_Testing.md`.
- Path variables (`OH_ROOT`, `FRONTEND_BUILD_DIR`) and working-directory contract: `../docs/knowledge/Build_Environment.md`.

Commands below use `OUT_DIR` for the host-tools output directory that contains `arkcompiler/`. Derive it from the validated `FRONTEND_BUILD_DIR` — for example `OUT_DIR="$(dirname "$(dirname "$FRONTEND_BUILD_DIR")")"` — or set it to the actual build output for the selected host and product. The integration runner may be invoked from the repository root (`python3 es2panda/test/runner.py ...`) or from `es2panda/` (`python3 test/runner.py ...`): it locates test data from its own script location, not from the current directory. Test262 must be run from the repository root.

## Shared runner behavior

Applies to every suite of `es2panda/test/runner.py`:

- The positional argument is the frontend build directory: `"$FRONTEND_BUILD_DIR"`.
- **Case selection.** `--filter`/`-f` (default `*`) is an fnmatch glob matched against the full test-file path, not a regular expression and not a basename filter. `*` crosses directory separators, so `-f "*unicode*"` selects every test whose path contains `unicode` anywhere — in the current tree that includes files under `test/parser/js/`, not only `test/parser/unicode/`. `--regression` additionally runs a fixed API/bytecode version-matrix self-check — 24 commands covering API versions 8–16 plus the API12 betas, each via direct `es2abc` and via `node scripts/ts2abc.js`, reported as `Summary(Target bc version)` — unconditionally, without case files and unaffected by `--filter`. A run reporting `Total: 0` means the filter matched nothing: fix the pattern; zero cases is never a pass.
- **Pass criteria.** For snapshot-comparison suites (regression, compiler, bytecode, patch) a case passes when the captured output equals the expected snapshot and the frontend exit code is 0 or 1. Other suites deviate: version-control VM runs accept exit codes 0/1/255 and compare by substring containment for unsupported-version cases; debugger/base64 fail on any non-empty stderr without checking exit codes; TSC passes on frontend exit code 0 alone (its section describes this). The runner prints a `Summary(<suite>)` block with `Total`/`Passed`/`Failed` counts and exits 1 when any case failed. Judge results from the summary counts, not only from the exit code. Use the `Total` line to confirm the expected cases ran — never compare it against a memorized fixed count: case counts change as cases are added or removed.
- **Snapshots.** Expected output is `<test-file-stem>-expected.txt` next to the test file (compiler cases with assembly comparison use `-expected.pa.txt`). Directory-style suites (patch, base64, debugger, and the compiler projects) instead keep an `expected.txt` inside each case directory; patch/debugger/base64 comparisons skip its first 12 license lines. Never edit a snapshot to silence a failure without tracing the regression first.
- **Helper options.** `--no-progress` (disable progress bar), `--jobs N`, `--error` (print stderr and repro command on failure), `--verbose`.
- **Do not rely on** `--test-list`, `--update`, or `--abc-to-asm`: they are registered but not implemented against the current tree (`--abc-to-asm` expects a `test/abc2asm/` directory that does not exist). `--parser`, `--optimizer`, and `--patch` are not options of this runner; use the explicit suite switches below.
- **Stale frontend binaries.** Every integration suite invokes `$FRONTEND_BUILD_DIR/es2abc`. A frontend built from another branch or worktree produces snapshot mismatches against the committed `-expected.txt` files (observed: `--dump-ast` position fields such as source line numbers differing between builds). Rebuild the frontend for this checkout before judging such failures as regressions.

## C++ unit tests

**Working directory** OpenHarmony source root (`$OH_ROOT`) for building; anywhere for running a built binary.

**Prerequisites** A built frontend. Targets are registered in `es2panda/unittest/BUILD.gn` and aggregate into the `es2abc_tests` group (`es2panda/BUILD.gn`), which `bundle.json` registers as the component test target; the group has Linux-host deps only.

**Command**

```bash
cd "$OH_ROOT"
./build.sh --product-name rk3568 --build-target arkcompiler/ets_frontend/es2panda:es2abc_tests --no-prebuilt-sdk
```

**Test data** Unit-test sources are grouped by component under `es2panda/unittest/`: `lexer/`, `parser/` (including `program/`, `module/`, `context/`), `aot/`, `compiler/`, `util/`. There are no `binder/` or `ir/` unit-test groups: binder behavior is covered by parser-regression cases under `test/parser/binder/**`, and IR node behavior by the parser/compiler suites. Each `unittest/BUILD.gn` target is one gtest executable; the current file defines 11 (for example `lexer_test`, `parser_test`, `compilerImpl_test`, `resolveDepsRelation_test`, `findAccessorPartner_test`) — treat `unittest/BUILD.gn` as the source of truth.

**Case selection** One executable per component. Build binaries land in `$OUT_DIR/tests/unittest/arkcompiler/ets_frontend/<target>`. Run a binary directly and select gtest cases:

```bash
UNIT="$OUT_DIR/tests/unittest/arkcompiler/ets_frontend/lexer_test"
"$UNIT" --gtest_list_tests                 # enumerate suites/cases
"$UNIT" --gtest_filter="LexerTest.TestIdentifier"
```

Verify the changed case plus nearby cases in the same suite. A stale `out/` tree can contain binaries that no longer match `unittest/BUILD.gn` (targets added or removed since the last build): for example, a local `out/` built from another work branch contained `methodProfileParser_test` and `updateModuleNameIfNeeded_test` binaries that `unittest/BUILD.gn` does not define on this branch. Cross-check the binary set against `unittest/BUILD.gn` (for example `git ls-files 'es2panda/unittest/**'` plus the targets in `unittest/BUILD.gn`), and rebuild before relying on a binary. A target build alone is not evidence that the binaries were executed.

**Pass criteria** gtest `[ PASSED ]` line with exit code 0; `[  FAILED  ]` with any non-zero count is a failure. For `es2abc_tests`, the GN action runs the binaries via the ets_runtime script `run_ark_executable.py`; inspect the action log to confirm each binary ran and passed.

## Parser regression suite

**Working directory** Repository root or `es2panda/`.

**Prerequisites** Built frontend; no JS runtime needed.

**Command**

```bash
python3 test/runner.py --regression --no-progress "$FRONTEND_BUILD_DIR"
# failure detail with stderr and repro commands:
python3 test/runner.py --regression --no-progress --error "$FRONTEND_BUILD_DIR"
```

**Test data** `es2panda/test/parser/**` organized by area: `parser/js/`, `parser/script/`, `parser/ts/` (including `type_checker/`, `transformed_cases/`, declaration cases), `parser/binder/` (with `noModule/`, `api12beta2/`, `debugInfo/`), `parser/commonjs/`, `parser/unicode/`, `parser/annotations/`, `parser/sendable_class/`, and others. The selector runs sub-suites reported separately as `Summary(Regression)`, `Summary(Transformer)`, `Summary(Target bc version)`, and `Summary(TransformerInTargetApiVersion10)`.

**Case selection** Shared `--filter` path glob, for example `-f "*keyword*"` or `-f "*unicode*"`.

**Pass criteria** All sub-suite summaries report `Failed: 0` and the runner exits 0; every selected case compared against its `-expected.txt` snapshot.

## Compiler execution suite

**Working directory** Repository root or `es2panda/`.

**Prerequisites** Built frontend plus the matching JS runtime and library paths. The authoritative values of `RUNTIME_DIR` and `TEST_LD_LIBRARY_PATH` (including the prebuilt toolchain library path) are defined in `../docs/knowledge/ES2Panda_Testing.md` section 1; with `OUT_DIR` derived as above:

```bash
RUNTIME_DIR="$OUT_DIR/arkcompiler/ets_runtime"
```

**Command**

```bash
python3 test/runner.py --compiler --no-progress \
  --js-runtime "$RUNTIME_DIR" --LD_LIBRARY_PATH "$TEST_LD_LIBRARY_PATH" \
  "$FRONTEND_BUILD_DIR"
```

**Test data** `es2panda/test/compiler/**` (including `ts/projects`, `protobin`, `abc2program`, `commonjs`, `interop`, ...) and `es2panda/test/optimizer/js/**`. Sub-suites are reported per selector, for example `Summary(Compiler)` and `Summary(FilesInfo)`.

**Case selection** Shared `--filter` path glob applies to per-file case directories only. Project-based sub-suites ignore `--filter` and always append their full sets: `FilesInfo` (all `filesInfoTest` projects), `protobin` (`compiler/protobin/*`), and `abc2program` (`compiler/abc2program/*`) — `add_directory` appends these without filtering. For example `-f "*crashStack*"` selects the six crashStack cases, while `Summary(Compiler)` totals still include the unconditional project tests and `Summary(FilesInfo)` still reports its whole project set. These totals are filter-scoped: an unfiltered `--compiler` run executes the whole suite — over a thousand cases in the current tree, and the exact count changes as cases are added or removed — so do not read a filtered run's counts as suite coverage; take the effective total from the `Summary(Compiler)` block of the actual run.

**Pass criteria** Compiles the case with `es2abc`, executes it with `ark_js_vm`, and compares the output snapshot; `Failed: 0` in every summary and exit code 0.

## TypeScript conformance suite

**Working directory** Repository root or `es2panda/`.

**Prerequisites** Built frontend. Case data comes from the TypeScript checkout: `prepare_tsc_testcases` reuses `$OH_ROOT/third_party/typescript` when present and clones the openharmony `third_party_typescript` mirror (default branch, no ref pinned) otherwise. Case counts depend on the TypeScript checkout version: record the checkout commit when reporting counts, or recount when your checkout differs. No local snapshot files are used for this suite.

**Command**

```bash
python3 test/runner.py --tsc --no-progress "$FRONTEND_BUILD_DIR"            # reuses third_party/typescript
python3 test/runner.py --tsc --no-progress --tsc-path "$OH_ROOT/third_party/typescript" "$FRONTEND_BUILD_DIR"
```

**Test data** `tests/cases/compiler/**` and `tests/cases/conformance/**` under the TypeScript checkout. Negative cases — those with a `tests/baselines/reference/*.errors.txt` baseline — and multi-file cases (`@filename` options) are skipped and not executed; the baselines are used only to identify them, not as a comparison target. The ignore list is `es2panda/test/test_tsc_ignore_list.txt`; `--no-skip` disables it.

**Case selection** Shared `--filter` path glob, for example `-f "*restElement*"`.

**Pass criteria** The runner invokes the frontend in `--parse-only` mode and passes a case on frontend exit code 0 alone; there is no baseline-output comparison. The suite passes when `Summary(TSC)` reports `Failed: 0` and the runner exits 0.

## Patch and reload suites

**Working directory** Repository root or `es2panda/`.

**Prerequisites** Built frontend and the JS runtime/library paths from the compiler-execution suite; the matching baseline patch and runtime for the tested API version.

**Command**

```bash
python3 test/runner.py --hotfix --hotreload --coldfix --coldreload \
  --js-runtime "$RUNTIME_DIR" --LD_LIBRARY_PATH "$TEST_LD_LIBRARY_PATH" \
  --no-progress "$FRONTEND_BUILD_DIR"
```

**Test data** `es2panda/test/patch/<version-dir>/{hotfix,hotreload,coldfix,coldreload}/...` with `test/patch/11` and `test/patch/currentVersion/` as the current version directories. Each case directory contains an `expected.txt` (the first 12 license lines are skipped when comparing); `--error` keeps intermediate `.abc`/`.map` artifacts for diagnosis.

**Case selection** Shared `--filter` path glob (for example `-f "*hotreload*"`), or run the four selectors separately.

**Pass criteria** Generated patch output matches the case's `expected.txt` and, where execution is involved, the runtime result matches; `Failed: 0` per suite summary.

## Base64, bytecode, debugger, and debug suites

**Working directory** Repository root or `es2panda/`.

**Prerequisites** Built frontend only. These suites drive `es2abc` (`--base64Output` round-trips, `--module` with optional `--debug-info`, `--parse-only --dump-ast`) and compare its output; no JS runtime is invoked.

**Command**

```bash
python3 test/runner.py --base64    --no-progress "$FRONTEND_BUILD_DIR"
python3 test/runner.py --bytecode  --no-progress "$FRONTEND_BUILD_DIR"
python3 test/runner.py --debugger  --no-progress "$FRONTEND_BUILD_DIR"
python3 test/runner.py --debug     --no-progress "$FRONTEND_BUILD_DIR"
```

**Test data** `test/base64/` (including `availableTargetApiVersion/{9,10,11,12}`), `test/bytecode/` (including `ts/cases`, `ts/ic`, `ts/api11`, `ts/api12`, `ts/api18`, `commonjs`, `watch-expression`), `test/debugger/{debugger-in-debug,debugger-in-release}`, `test/debug/parser`.

**Case selection** `--bytecode` and `--debug` select cases through the shared `--filter` path glob; `--base64` and `--debugger` run fixed case lists registered in the runner (`Base64Runner.add_test`, `DebuggerRunner.add_test`) and are not narrowed by `--filter`.

**Pass criteria** `Failed: 0` per suite; the file-type suites (`--bytecode`, `--debug`) compare against `<stem>-expected.txt` snapshots, while `--base64` and `--debugger` compare the `expected.txt` inside each case directory (first 12 license lines skipped). The version-dependent directories must run against the matching target API version.

## API version-control suite

**Working directory** Repository root or `es2panda/`.

**Prerequisites** Built frontend, the JS runtimes named in `es2panda/test/config.py` (`ARK_JS_VM_LIST`), and network access for the version-tool repositories cloned into the build directory by the runner (`ark_js_vm_version`, `es2abc_version`; default branch, `--depth=1`, no ref pinned). `MIN_SUPPORT_BC_VERSION` and the API-to-bytecode map come from `config.py`; do not freeze the supported-version list in documentation.

**Command**

```bash
python3 test/runner.py --version-control --no-progress \
  --js-runtime "$RUNTIME_DIR" --LD_LIBRARY_PATH "$TEST_LD_LIBRARY_PATH" \
  "$FRONTEND_BUILD_DIR"
```

**Case selection** `--vc-versions API12,API18` restricts the API versions (an entry like `API12` matches its betas); `--vc-phase source,abc,es2abc` restricts phases (source-level compile plus VM matrix, ABC-input recompile plus VM, and recompiling inputs generated by old `es2abc` versions, compile-only); shared `--filter` applies to case paths.

**Pass criteria** Per-phase and per-version summaries report `Failed: 0`. Because the suite iterates a version matrix, record which versions actually ran.

## Test262 conformance

**Working directory** Repository root (mandatory: the runner resolves suite data relative to `test262/` in the current directory).

**Prerequisites** Built frontend and the built `ark_js_vm`; the suite prepares `test262/data`, `test262/harness`, and `test262/eshost` from pinned external repositories (see `test262/config.py`) with patches applied, and runs `npm install` in harness/eshost on first use. Both modes are required for dynamic compiler changes:

**Command**

```bash
cd "$OH_ROOT/arkcompiler/ets_frontend"

# Source mode
python3 test262/run_test262.py --es2022 all \
  --ark-frontend-binary="$FRONTEND_BUILD_DIR/es2abc" --ark-frontend=es2panda \
  --product-name=rk3568 --timeout=3000000

# Mixed / ABC-to-program mode
python3 test262/run_test262.py --es2022 all \
  --ark-frontend-binary="$FRONTEND_BUILD_DIR/es2abc" --ark-frontend=es2panda \
  --product-name=rk3568 --timeout=3000000 --abc2program
```

`--ark-frontend` defaults to the legacy `ts2panda` route: passing `--ark-frontend=es2panda` is mandatory for this module. `--abc2program` is incompatible with `--ark-aot`/`--run-pgo`. `--timeout` is per-case milliseconds.

**Case selection** `--file`/`--dir` take paths prefixed with the suite directory, for example `--file test262/data/test_es2022/built-ins/Object/hasOwn/hasown_inherited_getter_configurable_enumerable.js`; a bare case path is rejected with `can not found`. `--es2022 only` runs the ES2022 list only; `all` adds es5+es2015+es2021+intl; `--ci-build` runs the `CI_tests.txt` subset.

**Pass criteria** The runner exits 0 regardless of failures: judge from the per-case artifacts (`out/test262/<suite>/**.pass`/`.fail`) and `out/test262/result.txt` (written by the harness reporter), distinguishing pass, compile failure, runtime failure, timeout, and skip. Full-suite requirements and reporting rules: `../docs/knowledge/ES2Panda_Testing.md` section 4 and `test262/AGENTS.md`.

## Downstream runtime and version self-checks

Build-level checks owned by the companion `runtime_core` repository; commands and acceptance criteria are maintained in `../docs/knowledge/ES2Panda_Testing.md` sections 5–8 (runtime_core UT, verifier tests, disassembler host-tools build, fuzz build). Record build success separately from any execution evidence — a build passing does not show the tools were exercised on this change's output.

The instruction/ABC version self-check runs quickly and is owned by this route's checklist:

```bash
cd "$OH_ROOT"
python3 arkcompiler/runtime_core/isa/check_version.py
```

`No change in version!` is the pass signal; `[IMPORTANT] Version change detected ...` requires contacting the version owner and calling out instruction/ABC compatibility impact; an error is a failed check, never a pass. The script does not replace bytecode-compatibility regression.

## Locating tests from a source change

First apply the selection rules in `AGENTS.md` section 7. Then map the affected source area to suites and select cases:

| Changed source area | Unit-test targets (`unittest/BUILD.gn`) | Integration data |
|---|---|---|
| `es2panda/lexer/**` | `lexer_test`, `keywordsUtil_test`, `token_test` | `test/parser/js/**`, `test/parser/unicode/**`, `test/parser/ts/**` via `--filter` |
| `es2panda/parser/**` (incl. `transformer/`) | `parser_test`, `program_test`, `parserContext_test`, `sourceTextModuleRecord_test` | `test/parser/ts/**` (incl. `transformed_cases/`), `test/parser/commonjs/**`; transformer output via `Summary(Transformer)` |
| `es2panda/binder/**` | none (covered by regression) | `test/parser/binder/**` |
| `es2panda/compiler/**` (incl. `templates/`) | `compilerImpl_test`, `holeCheckVarId_test` | `test/compiler/**` (runtime required), `test/bytecode/**`, `test/optimizer/js/**` |
| `es2panda/ir/**` | none (covered by suites) | `test/parser/ts/transformed_cases/**`, compiler suites, Test262 both modes |
| `es2panda/util/**` (patch, helpers) | `findAccessorPartner_test` | `test/patch/**` for patch helpers; affected feature's suite |
| `es2panda/aot/**` (CLI, options, emit) | `resolveDepsRelation_test` | affected feature's suite; `test/compiler/dts/**`, projects for emit/deps behavior |
| Bytecode/ISA version surfaces | `check_version.py` self-check | `test/bytecode/**`, version-control suite, Test262 both modes |

Verified examples (each command was executed on this checkout):

1. Lexer identifier/escape change → `lexer_test` cases plus parser regression on unicode cases:

   ```bash
   "$OUT_DIR/tests/unittest/arkcompiler/ets_frontend/lexer_test" --gtest_filter="LexerTest.TestIdentifier"
   python3 test/runner.py --regression --no-progress -f "*unicode*" "$FRONTEND_BUILD_DIR"
   ```

   Observed: gtest 1/1 passed; the regression run reported the matched unicode-path cases under `Summary(Regression)` and the fixed version-matrix self-check under `Summary(Target bc version)`, both with `Failed: 0`; exit 0.

2. Compiler crash-stack handling change → compiler execution on those cases:

   ```bash
   python3 test/runner.py --compiler --no-progress --js-runtime "$RUNTIME_DIR" \
     --LD_LIBRARY_PATH "$TEST_LD_LIBRARY_PATH" -f "*crashStack*" "$FRONTEND_BUILD_DIR"
   ```

   Observed: the filter matched the crashStack cases, all passing. `Summary(Compiler)` totals also included the unconditional project-based tests (`compiler/protobin/*` and `compiler/abc2program/*`) and `Summary(FilesInfo)` its full project set — none of these respect `--filter`, so their presence in the totals is expected. `Failed: 0` in every summary; exit 0.

3. TS transformation change → tsc conformance for the affected construct:

   ```bash
   python3 test/runner.py --tsc --no-progress -f "*restElement*" "$FRONTEND_BUILD_DIR"
   ```

   Observed (TypeScript checkout `b7adda2c81`, reused from `third_party/typescript`): all matched cases passed, exit 0. The count depends on the TypeScript checkout version — recount on your own checkout instead of reusing any number.

4. Single Test262 case for a builtin fix:

   ```bash
   python3 test262/run_test262.py --es2022 only --ark-frontend-binary="$FRONTEND_BUILD_DIR/es2abc" \
     --ark-frontend=es2panda --product-name=rk3568 \
     --file test262/data/test_es2022/built-ins/Object/hasOwn/hasown_inherited_getter_configurable_enumerable.js
   ```

   Observed: `out/test262/result.txt` reports `PASS ... (strict mode)` and a `.panda.strict.pass` artifact is written; the exit code alone is not evidence here.

When a filter matches more cases than intended, narrow it toward the directory (for example `-f "*parser/binder*"`); when it matches none, check that the pattern describes the path, not the file content.

## On-demand or environment-blocked suites

- **Legacy TestTs** (`testTs/`): legacy Node frontend contract. Requires the legacy `index.js` frontend and the pinned external TypeScript fixture (see `testTs/config.py`); runs as `python3 testTs/run_testTs.py --ark_frontend_tool <legacy index.js> --file <case>`. This is not the `runner.py --tsc` route. Missing legacy frontend or fixtures: record blocked, do not substitute a different frontend contract. Procedure: `../docs/knowledge/ES2Panda_Testing.md` section 10.
- **ECMAScript bytecode optimizer fixture** (`test_ecma_bcopt/`): two fixture files, no standalone runner or GN target. Locate a compatible optimizer/disassembler consumer before claiming coverage; if unavailable, record the gap. Procedure: `../docs/knowledge/ES2Panda_Testing.md` section 11.
- **CI-gated coverage**: the component CI target declared in `bundle.json` is `es2abc_tests` (Linux host). The PR-template gates (es2abc cases in Debug mode, verifier testing, RK 64-bit compilation, macOS SDK compilation, internal Test262) run on internal infrastructure not visible in this repository: they cannot be locally reproduced from these files and must be reported as external, not as covered.

## Result recording

Record the working directory, commands, suite summaries (`Total`/`Passed`/`Failed`), exit codes, and artifacts (for Test262, the `result.txt`/`.pass` files). Zero-case runs, skipped cases, and environment-blocked items must be listed with reasons. Full recording rules: `../docs/knowledge/ES2Panda_Testing.md` section 12.
