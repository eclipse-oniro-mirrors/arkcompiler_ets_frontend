# ets2panda Testing Guide

Which checks a change needs is defined by the [Test Selection Rules](AGENTS.md#7-test-selection-rules) in `ets2panda/AGENTS.md`. This page is the single execution entry for the es2panda compiler and the tests that target it. The compiler is the `es2panda` executable (`aot/main.cpp`) linked with the `es2panda-lib` and `es2panda-public` libraries; its C++ sources are `lexer/`, `parser/`, `varbinder/`, `checker/`, `ir/`, `compiler/`, `ast_verifier/`, `util/`, `evaluate/`, and `public/`. Modules with their own build and test setup (`bindings/`, `arkts_bindings/`, `declgen_ets2ts/`, `lsp/`, `staexpr2abc/`, `driver/`, `linter/`) are out of scope; see their own `AGENTS.md`.

Paths in this page are relative to `ets2panda/`. Set and validate `OH_ROOT` (OpenHarmony checkout root) and `STATIC_BUILD_DIR` (configured static CMake build directory of `arkcompiler/runtime_core/static_core`) with `docs/knowledge/Build_Environment.md` before running any recipe. Static ArkTS test sources use the `.ats` extension.

## Task Index

| To do this | Read |
|---|---|
| Build the compiler, `ark`, `verifier`, and the runner wrapper | [Environment and Build](#environment-and-build) |
| Run a URunner suite, or only some of its cases | [URunner Suites](#urunner-suites), [Selecting Cases](#selecting-cases) |
| Build and run C++ unit tests, or one test of a suite | [C++ Unit Tests (gtests)](#c-unit-tests-gtests) |
| Run the plugin, options, import path, or reload targets | [CMake-Registered Black-Box Targets](#cmake-registered-black-box-targets) |
| Place a new case, or learn how its suite decides pass and fail | [Test Fixtures and Expected Outputs](#test-fixtures-and-expected-outputs), [test/AGENTS.md](test/AGENTS.md) |
| Judge a result, or report one | [Pass Criteria](#pass-criteria), [Reporting Results](#reporting-results), [Blocked Conditions](#blocked-conditions) |
| Turn a change into a verification plan | [Plan the Verification](#plan-the-verification) |
| See a plan applied to a real change | [Example: Second Check of a Checked AST](#example-second-check-of-a-checked-ast), [Example: Lowering Checked by Its Generated Output](#example-lowering-checked-by-its-generated-output) |

## Plan the Verification

1. **Read the diff for consumers.** Name the behavior or invariant that changed, the stages and callers that depend on it (call sites, data flow, registrations, generated output), and the check that can observe the consequence. Include consumers outside the diff: one function can affect binding, type checking, plugins, diagnostics, or generated code elsewhere.
2. **Choose cases that can fail.** For each behavior change write one line: triggering input → result to observe → source of the expectation (specification, confirmed defect, or stable invariant) → case location. Check whether an existing case distinguishes the correct from the wrong behavior before adding one; placement and assertion rules are in [test/AGENTS.md](test/AGENTS.md).
3. **Verify in three rounds.**
   - Focused: the minimal reproduction and its neighbours. For a fix, confirm that the previous version fails on it; for a new feature, check against the specification; for a refactor, check that the invariant still holds.
   - Affected range: boundary, negative, and consumer cases. A protecting case may pass before and after the change. When an item says affected cases, state the selection basis and widen it when the range cannot be bounded.
   - Before submission: the mandatory column for every changed directory in the [Test Selection Rules](AGENTS.md#7-test-selection-rules) plus every triggered item and every changed case. A suite item is run in full. An affected-cases item is met by a selection that names a case for each affected behavior. Evidence from a run that targeted the same version stays valid.

The two worked examples show the result for a checker change and for a lowering change: [Second Check of a Checked AST](#example-second-check-of-a-checked-ast) and [Lowering Checked by Its Generated Output](#example-lowering-checked-by-its-generated-output).

## Environment and Build

**Working directory**: `$STATIC_BUILD_DIR`. Every target below is defined relative to the build root, and the URunner wrapper is generated there.

**Prerequisites**

- A configured static build with tests enabled (`PANDA_WITH_TESTS`). `test/CMakeLists.txt` returns before registering any target in this page when the build targets ARM32 (`PANDA_TARGET_ARM32`), or when `PANDA_ARM64_TESTS_WITH_SANITIZER` is set: an ARM64 build outside the Nightly CI mode with the address or thread sanitizer enabled.
- C++ unit tests additionally require `PANDA_REGRESSION_TESTS`; without it `test/unit/` is skipped entirely, together with the plugin tests and the `e2p_test_plugin_recheck` library that the `recheck` suite loads.
- The compiler is part of the build only when `PANDA_WITH_TOOLCHAIN` is on and the directory named by `ES2PANDA_PATH` exists (`runtime_core/static_core/tools/CMakeLists.txt`). `ES2PANDA_PATH` defaults to the real path of `runtime_core/static_core/tools/es2panda`, normally a link to `ets_frontend/ets2panda`; a build configured with `-DES2PANDA_PATH=<dir>` uses that directory instead. The configure output prints both values, and `$STATIC_BUILD_DIR/.urunner.env` records the frontend path that the runner uses. Check them for the current build instead of inferring it from the default link: when either condition is not met, the build has no `es2panda` and no target in this page.

**External dependency**: `arkcompiler/runtime_core` from the same `OH_ROOT` checkout provides the URunner (`static_core/tests/tests-u-runner-2`), the `ark` and `verifier` executables, `etsstdlib.abc`, and the CTS and functional test cases. The runner config records the frontend path at CMake configure time as the parent directory of the real path of `ES2PANDA_PATH`, so the runner and the build use the same compiler sources; use the sibling checkout of the same workspace.

**Build**

```sh
: "${OH_ROOT:?Set and validate OH_ROOT using Build_Environment.md}"
: "${STATIC_BUILD_DIR:?Set and validate the configured static output directory}"
cmake --build "$STATIC_BUILD_DIR" --target es2panda ark verifier
```

**Runner wrapper**: Configuring the build generates `$STATIC_BUILD_DIR/runner.sh` together with `$STATIC_BUILD_DIR/.urunner.env` (repository paths, build directory, and work directory). The wrapper invokes the runner source script from `runtime_core` and always adds `--show-progress --force-generate --processes=all`; further options go after the suite name. All runner recipes use this wrapper:

```sh
"$STATIC_BUILD_DIR/runner.sh" <workflow> <suite> [<options>]
```

`<workflow>` and `<suite>` are the file names under `cfg/workflows/` and `cfg/test-suites/` of the runner. Options are defined in the runner's `runner/options/` package; the ones used on this page are `--processes=<N>|all`, `--verbose=all|short|silent`, `--test-list=`, `--test-file=`, `--rerun-failed`, `--with-js`, and `--exclude-ignored-tests`.

## URunner Suites

The suites in the first table consume cases or lists from this repository. Their configuration lives in the companion runner (`cfg/test-suites/<suite>.yaml`), whose `collections` keys are the case directories listed below.

| Suite | Workflow | Cases (`collections` under `test-root`) | Lists (`test/test-lists/`) | Expected result |
|---|---|---|---|---|
| `astchecker` | `es2panda-verifier` | `test/ast/parser/{ets,ts,js,as}`, `test/ast/compiler/{ets,ts,js}` | `astchecker/` | Inline diagnostics annotations in the case |
| `parser` | `es2panda-verifier` | `test/parser/{ets,ts,js,as}`, `test/compiler/{ets,ts,js}` | `parser/` | `<stem>-expected.txt` compared with the `--dump-ast` output |
| `ets-runtime` | `panda-int` (compile, verify, execute on `ark`); `es2panda-verifier` stops after verification | `test/runtime/ets/` | `ets-runtime/` | `arktest.*` assertions in the case; `.expected` sidecar for output-checking cases |
| `recheck` | `es2panda-verifier` | `test/{compiler,parser,runtime}/ets`, `test/ast` | `recheck/` | Exit code 0 of the run with the `e2p_test_plugin_recheck` plugin, which is built separately ([Running a Suite](#running-a-suite)) |
| `srcdumper` | `run-srcdumper` | `test/{compiler,parser,runtime}/ets`, `test/ast`, `test/srcdump` | `srcdumper/` | AST dump of the case equals the AST dump of its re-compiled source dump |

The `astchecker` and `parser` suites do not select their `js` collections by default. Add `--with-js` when a change affects input that is shared with JS sources.

The CTS and functional suites are cross-stage regression for the compiler, but their cases and lists are owned by `runtime_core` (`static_core/plugins/ets/tests/`), not by this repository.

| Suite | Workflow | Ninja target |
|---|---|---|
| `ets-cts` | `panda-int` | `ur_ets_cts` |
| `ets-cts-7.0` | `panda-int` | `ur_ets_cts_70` |
| `ets-func-tests` | `panda-int` | `ur_ets_func` |

### Running a Suite

Ninja targets exist only for the `panda-int` and `es2panda-verifier` workflows (`add_urunner_target` in the runner rejects other workflows), and they serve local development only:

```sh
ninja -C "$STATIC_BUILD_DIR" ur_ets_runtime        # panda-int          ets-runtime
ninja -C "$STATIC_BUILD_DIR" ur_ets_astchecker     # es2panda-verifier  astchecker
ninja -C "$STATIC_BUILD_DIR" self_check_frontend   # ets-runtime, ets-func-tests, astchecker, parser, ets-cts-7.0, ets-cts
```

`self_check_frontend` runs the six suites sequentially and also depends on the `code-style-check` target and on the static analysis check of the changed files; `test/CMakeLists.txt` declares both targets as its dependencies.

The `parser`, `recheck`, and `srcdumper` suites have no ninja target; run them through the wrapper directly:

```sh
"$STATIC_BUILD_DIR/runner.sh" es2panda-verifier parser
cmake --build "$STATIC_BUILD_DIR" --target e2p_test_plugin_recheck   # recheck: build its plugin first
"$STATIC_BUILD_DIR/runner.sh" es2panda-verifier recheck
"$STATIC_BUILD_DIR/runner.sh" run-srcdumper srcdumper
```

The `recheck` suite loads `e2p_test_plugin_recheck`, a shared library registered in `test/unit/plugin/CMakeLists.txt` that the build command in [Environment and Build](#environment-and-build) does not produce. The plugin directory is registered only when `PANDA_REGRESSION_TESTS` is on and neither the address nor the thread sanitizer is enabled. When the target cannot be built, report `recheck` as blocked; a missing plugin is not a checker result.

To run `ets-runtime` without executing the cases (compile and bytecode verification only), as a diagnostic shortcut:

```sh
"$STATIC_BUILD_DIR/runner.sh" es2panda-verifier ets-runtime
```

Such a run does not satisfy an `ets-runtime` item of the selection rules: that item requires the executed assertions of the `panda-int` workflow.

To pass runner options, append them after the suite name, for example `--verbose=short`.

#### Example: Second Check of a Checked AST

Commit `6bf2f4e67` changed `checker/ets/function.cpp` only: a call that leaves out a middle optional parameter and ends with a trailing lambda has to survive a second check of the same tree.

1. `test/runtime/ets/recheck_trailing.ats` asserts the value that the call returns. That protects the result of the call and cannot show that a second check took place. The plugin `test/unit/plugin/e2p_test_plugin_recheck.c` calls `AstNodeRecheck` after the first check, which is the path that the `recheck` suite exercises.
2. The two suites have different `test-root` values, so the same file has a different relative path in each command:

   ```sh
   cmake --build "$STATIC_BUILD_DIR" --target e2p_test_plugin_recheck
   "$STATIC_BUILD_DIR/runner.sh" es2panda-verifier recheck --test-file=runtime/ets/recheck_trailing.ats
   "$STATIC_BUILD_DIR/runner.sh" panda-int ets-runtime --test-file=recheck_trailing.ats
   ```

3. Confirm from both reports that the selection matched this one case ([Selecting Cases](#selecting-cases)). The plugin exits with code 0 without checking again when the first check reported an error, so for this positive case also confirm that the first check is clean: exit code 0 alone does not show that the second check ran. To assert the state after the second check directly, use `test/unit/plugin/plugin_proceed_to_state_check_recheck_optional_params.cpp` as a design reference; it is not registered in `PLUGIN_TESTS`, so `es2panda-plugin-test` does not run it.
4. `plugin_proceed_to_state_check_recheck_trailinglambda.cpp` is a registered plugin case that compares the transferred node before and after the second check; it serves as the protecting case. Then apply the `checker/` row of the selection rules, relevant CTS cases included. One of them is the CTS case generated from `trlambda_func.params.yaml` that calls `foo('Hello')` with a trailing lambda and without the middle parameter: it asserts that the parameter is `undefined` and that the lambda runs, which `recheck_trailing.ats` cannot show because `foo` returns a fixed value there. A generated name ends with the position of the case in its template unless the case sets a suffix of its own, so compare the generated content with the template before selecting it:

    ```sh
    "$STATIC_BUILD_DIR/runner.sh" panda-int ets-cts --test-file=17.experimental_features/14.trailing_lambdas/trlambda_func_16.ats
    ```

### Selecting Cases

A curated list contains one case path per line, relative to the `test-root` of the suite (the tracked lists under `test/test-lists/` use the same format). `--test-file` takes one such path.

```sh
# Only the cases listed in a file.
"$STATIC_BUILD_DIR/runner.sh" es2panda-verifier astchecker --test-list=<path-to-txt>
# Only the failures of the previous run.
"$STATIC_BUILD_DIR/runner.sh" es2panda-verifier astchecker --rerun-failed
# One case.
"$STATIC_BUILD_DIR/runner.sh" es2panda-verifier astchecker --test-file=ast/parser/ets/AllowSequence.ats
```

`--test-file` stops with an error when the path does not exist. `--test-list` does not: a missing list file, an empty list, and entries that resolve to no case are only logged, and when the list resolves to nothing the runner selects cases the default way, that is the whole suite. Before a run with `--test-list`, check that the list is readable and not empty. After the run, compare the case IDs of the report with the entries of the list: an entry that resolved to no case is a missing case even when the run is green, and a report with more cases than the list shows that the runner fell back to the whole suite. Prefer `--test-file` for single cases.

Selection options narrow a run for a focused iteration. Whether the result is enough before submitting is decided by the selection rules: an item marked as a suite is run in full, and an item marked as affected cases is met by a selection that names the case for each affected behavior. A selection that matches zero cases is a failed selection, not a pass.

An expected file is checked only when its case runs. When a diagnostic changes, or a transform before `ResolveIdentifiers` changes the `--dump-ast` output, the `parser` cases whose golden files hold the old output fail, whatever directory the change is in. To find them after a diagnostic changed, search the `-expected.txt` files for the diagnostic number and select the case of each file; a new diagnostic is in none of the stored files, so also select the cases whose input triggers it. After a transform changed, select the cases whose input uses the related syntax. Run the whole suite when the range cannot be bounded. Commit `d64e54e43` added the warning `W971874` in `checker/ets/arithmetic.cpp` and updated two golden files of the `parser` suite, which belong to these cases:

```sh
"$STATIC_BUILD_DIR/runner.sh" es2panda-verifier parser --test-file=compiler/ets/null_coalescing_generic_1.ats
"$STATIC_BUILD_DIR/runner.sh" es2panda-verifier parser --test-file=parser/ets/binary_op.ats
```

## C++ Unit Tests (gtests)

C++ unit tests are registered with `ets2panda_add_gtest(<name> CPP_SOURCES ...)` in `test/unit/*/CMakeLists.txt`. Each registration builds `$STATIC_BUILD_DIR/bin-gtests/<name>` and a runner target `<name>_gtests`; all of them belong to the `es2panda_gtests` group unless the registration passes another `TEST_GROUP`.

```sh
ninja -C "$STATIC_BUILD_DIR" es2panda_gtests                 # build and run the whole group
ninja -C "$STATIC_BUILD_DIR" lambda_lowering_test_gtests     # one suite (lowering regression)
ninja -C "$STATIC_BUILD_DIR" es2panda_public_test_gtests     # one suite (public C API)
ninja -C "$STATIC_BUILD_DIR" qemu_excluded_gtests            # the ast_verifier_test_* suites only
```

`es2panda_gtests` also depends on the `qemu_excluded_gtests` group (`ast_verifier_test_1` to `ast_verifier_test_4`), except in a QEMU build (`PANDA_QEMU_BUILD`). Targets disappear as a group when a directory above them returns early. With the address sanitizer enabled (`PANDA_ENABLE_ADDRESS_SANITIZER`), `test/unit/public/CMakeLists.txt` registers nothing, so `es2panda_public_test`, the `es2panda_api_*` tests, `ast_builder_test`, `ast_verifier_test_1` to `ast_verifier_test_4`, and the `qemu_excluded_gtests` target are absent; with the address or thread sanitizer, `test/unit/plugin/CMakeLists.txt` registers nothing ([Running a Suite](#running-a-suite)). Report such a suite as not built instead of treating it as passed.

To filter inside a suite, run the binary directly. Take the suite name from the `TEST(` or `TEST_F(` line of the test source; the tests of `lambda_lowering.cpp` are registered as `LambdaLoweringTest`:

```sh
LD_LIBRARY_PATH="$STATIC_BUILD_DIR/lib" "$STATIC_BUILD_DIR/bin-gtests/lambda_lowering_test" --gtest_filter='LambdaLoweringTest.*'
```

A filter that matches no test also exits with status 0. Confirm from the output that the suite name and the number of tests that ran match the selection; `--gtest_list_tests` lists the registered tests of a binary.

The `es2panda_gtests` group also contains the suites of separately maintained modules that register under `test/unit/` (`test/unit/lsp/`, `test/unit/declgen/`); a failure there is not evidence of a compiler regression until the owning module's guide is consulted.

#### Example: Lowering Checked by Its Generated Output

Commit `c9653c409` protected a lowering change with an output check and two runtime tests. `test/unit/lowerings/CMakeLists.txt` registers the binary `lambda_lowering_test`, and the `TEST_F` lines of `lambda_lowering.cpp` give the filter `LambdaLoweringTest.*`.

| Failure to catch | Evidence that catches it |
|---|---|
| One top-level lambda generates two classes | `singleLambdaClassForInferenceOnlyInitializer` asserts a class count of 1. The extra class is never executed, so a returned value cannot reveal it. |
| The fix removes a class that is needed | `typedLambdaStillSingleClass` (explicitly typed lambda) and `arrayWrappedMultipleLambdasProduceOneEach` (two lambdas, two classes) keep the correct invariant. |
| Removing the duplicate breaks captures | `test/runtime/ets/lambda_dedup_captures.ats` executes the lambda and asserts `f(3) == 5`. |
| Removing the duplicate breaks a program that combines lambdas | `test/runtime/ets/lambda_dedup_multi.ats` calls two top-level lambdas through each other and asserts `a(b(3)) == 7`. |

```sh
cmake --build "$STATIC_BUILD_DIR" --target lambda_lowering_test             # build the binary
LD_LIBRARY_PATH="$STATIC_BUILD_DIR/lib" "$STATIC_BUILD_DIR/bin-gtests/lambda_lowering_test" --gtest_filter='LambdaLoweringTest.singleLambdaClassForInferenceOnlyInitializer'
"$STATIC_BUILD_DIR/runner.sh" panda-int ets-runtime --test-file=lambda_dedup_captures.ats
"$STATIC_BUILD_DIR/runner.sh" panda-int ets-runtime --test-file=lambda_dedup_multi.ats
cmake --build "$STATIC_BUILD_DIR" --target lambda_lowering_test_gtests       # run the full lambda suite
```

For the filtered run, confirm that one test ran. The last command runs the `lambda_lowering_test` binary only. Before submission, the `compiler/lowering/` row of the selection rules still applies: the lowering gtests in full, the `astchecker` suite as diagnostic regression, and the affected runtime cases. The gtests in full means every gtest registered in `test/unit/lowerings/CMakeLists.txt`, not only the lambda suite; some registrations are left out with the address sanitizer enabled, so compare them with the targets that the current build offers and list the ones that are blocked. A run of this example alone closes the lambda suite and the two runtime cases only.

Report the cases by [Reporting Results](#reporting-results). Coverage of a successful transformation needs a valid input that reaches the phase and an assertion on its output.

For a static ArkTS case, the `astchecker` suite does not show that the output of a lowering phase after the checker is valid: its `Node` assertions read the `--dump-ast` snapshot, which is taken before the checker ([Test Fixtures and Expected Outputs](#test-fixtures-and-expected-outputs)). An error present at the end of `plugins-after-check` stops the lowerings that follow, so a case whose expected error comes from the checker shows nothing about them. A lowering can itself emit an expected error: `test/ast/parser/ets/type_from_union_tuple.ats` expects `ESE0284` and `ESE0286`, which `TypeFromLowering` reports, and the case verifies the rejection path of that phase. A case that expects a warning only, such as `test/ast/parser/ets/illegal_union_member_exp.ats` with `W971874`, verifies the warning alone: it shows neither that the input was rejected nor what the later phases produced. None of these cases shows what the phase produces for a valid input. The input and the assertion for the changed phase are the ones of this example: `singleLambdaClassForInferenceOnlyInitializer` compiles a top-level lambda through `LambdaObjectConversion` and counts the generated classes, and the runtime cases execute the result.

## CMake-Registered Black-Box Targets

These targets drive the built `es2panda` executable or its plugin API from CMake instead of the URunner.

| Target | Registered in | Checks |
|---|---|---|
| `es2panda_tests_options` (and `es2panda_check_opts_*`) | `test/options/` | `--help` output of the compiler options |
| `es2panda-plugin-test`, `es2panda-plugin-ut-test` | `test/unit/plugin/`, `test/unit/plugin_ut/` | Plugin cases in their registered mode: compile with the plugin loaded, run the compiled output, or compare the compiler output with a golden file |
| `compare_manual_capi_and_idl` | `test/unit/plugin/` | Manual C API against the IDL-derived interface |
| `es2panda_module_resolution_tests` | `test/unit/import_path_manager/` | Runs the gtest suites `es2panda_import_path_manager_tests` and `es2panda_arktsconfig_parser_test`: module resolution, project configuration, and program lifecycle |
| `es2panda-tsconfig-*`, `es2panda-unit-test-fatal-error-*` | `test/tsconfig/` | arktsconfig handling and fatal-error reports |
| `es2panda-patch-ets-coldreload`, `es2panda-patch-ets-hotreload` | `test/reload/` | Patch and reload flows driven by `test/reload/runner.py` |
| `decl-dump-test`, `es2panda_relative_path_to_file` | `test/unit/decl_dump/`, `test/unit/relative_path/` | Declaration dump and relative path handling |

```sh
cmake --build "$STATIC_BUILD_DIR" --target es2panda_module_resolution_tests
ninja -C "$STATIC_BUILD_DIR" es2panda_tests_options
ninja -C "$STATIC_BUILD_DIR" es2panda-plugin-test
```

`es2panda_module_resolution_tests` is a custom target without commands of its own; it depends on the two `<name>_gtests` targets named in the table. The directory that defines it is skipped when `PANDA_WITH_ETS` is off or `PANDA_TARGET_MOBILE` is set.

`es2panda-plugin-test` registers each plugin case in one of three modes. A COMPILE case must compile with its plugin loaded, so the checks of the plugin run. A RUNTIME case is compiled and its output is then executed with `ark`. An EXPECTED case is compiled and the compiler output is compared with the golden file `<test>-expected.txt` of the case; only these cases have such a file. `update-es2panda-plugin-test-expected` regenerates the golden files of the EXPECTED cases. Run it with `-j1`, as its definition requires, only after the intended behavior change is confirmed, and review the difference like any other expectation. It is not a step for an ordinary failing run.

`es2panda_tests` is the umbrella target for the black-box suites in this table except `es2panda_module_resolution_tests`, which is run on its own (its two gtest suites are also part of `es2panda_gtests`). The umbrella also pulls in the suites of separately maintained modules (`declgen-ets2ts-plugin-test`, `declgen-ets-test_namecache`, `gluegen_e2e_tests`, `arkts_bindings_tests`) when those modules are part of the build.

### Utility Change Targets

A change under `util/` is verified by the target that matches the changed code. The gtests among them build `$STATIC_BUILD_DIR/bin-gtests/<name>` and a `<name>_gtests` target like any other gtest.

| Change under `util/` | Target | Kind |
|---|---|---|
| Compiler options | `es2panda_tests_options` | CMake target |
| Name mangling | `es2panda_name_mangling_tests` | gtest |
| Diagnostic engine | `es2panda_diagnostic_engine_error_limit_tests` | gtest |
| AST builders | `ast_builder_test` | gtest |
| Obfuscation name cache (`ir/obfuscationNameCache.*`) | `es2panda_obfuscation_namecache_tests` | gtest |
| Import path manager and ArkTS configuration | `es2panda_module_resolution_tests` | CMake target that depends on two gtest suites |

Any other `util/` change follows the row of the stage whose behavior changed in the [Test Selection Rules](AGENTS.md#7-test-selection-rules).

## Smoke Commands

A single compile, verify, and run without the test infrastructure. Run from `$STATIC_BUILD_DIR`, which contains `./bin`; `fault.ats` is a minimal static ArkTS source:

```bash
./bin/es2panda --extension=ats --opt-level=0 --output=out.abc fault.ats
./bin/verifier --boot-panda-files=./plugins/ets/etsstdlib.abc --load-runtimes=ets out.abc
./bin/ark --boot-panda-files=./plugins/ets/etsstdlib.abc --load-runtimes=ets --panda-files=out.abc out.abc fault.ETSGLOBAL::main
```

A green smoke run shows only that the built compiler, verifier, and runtime work on one input; it does not replace the suites selected by the rules.

## Test Fixtures and Expected Outputs

Placement rules are in [test/AGENTS.md](test/AGENTS.md); this section records how each suite decides pass and fail.

- **`astchecker`** (`test/ast/`): expected diagnostics are written inside the case as `/* @@? <line>:<col> <Severity> <Message> */`. The validator compares them with the diagnostics es2panda prints, so a negative case needs no sidecar file. A `Node` assertion is matched against the `--dump-ast` snapshot described under `parser`. Credit only the assertions that were evaluated, including the `Node` checks of a negative case. For a static ArkTS case, the snapshot is taken before the checker, and when the checker reports an error the compiler stops after the checker, so the later lowering phases do not run: such a negative case shows its diagnostics and the structure described by its `Node` assertions, and nothing about a later phase. When a lowering phase reports the error, the input has reached that phase: the case shows that the phase rejects the input, not what the phase produces for a valid one. A positive static ArkTS case runs every phase and ends with the AST verifier check that closes the compile, with the invariants enabled by default; its pass shows that these invariants hold, not that a particular transform ran. The collections differ in compiler flags (`ast/parser/js`, `ast/parser/ts`, and `ast/parser/as` compile with `--parse-only`), so credit a case by the assertions that its own collection evaluates.
- **`parser`** (`test/parser/`, `test/compiler/`): each case has a `<stem>-expected.txt` golden file holding the `--dump-ast` output. For a static ArkTS input, `--dump-ast` prints one snapshot when the `ResolveIdentifiers` phase starts, before `CheckerPhase` and the lowerings that follow it: the snapshot shows the transforms that run earlier and is not updated by later ones. Diagnostics go to the same output and the whole output is compared, so a changed diagnostic for a case changes its golden file as well. To inspect the output of a later phase, use `--dump-after-phases=<PhaseName>` (for the lambda conversion, `LambdaObjectConversion`) or a test that asserts on that output. The validator fails a case whose golden file is missing and compares the stored text with the compiler output after stripping whitespace and normalizing build-system paths. The legacy cases in `test/parser/ets/` are maintain-only (`test/AGENTS.md` §2); do not extend them for new behavior.
- **`ets-runtime`** (`test/runtime/ets/`): cases are static ArkTS sources (`.ats`) using `arktest.assert*` helpers and `arktest.expectThrow` for expected runtime exceptions. Cases whose printed output is checked carry a `.expected` sidecar. Standard error is compared with an optional `<case>.expected.err` sidecar; a case without that file fails when its standard error is not empty, and no case under `test/` has the file.
- **`recheck`**: the case is compiled with the `e2p_test_plugin_recheck` plugin and `--exit-after-phase plugins-after-check`; the case passes when es2panda exits with code 0.
- **`srcdumper`**: the case is compiled with the source dump enabled, the dump is compiled again, and `compare-dumps.sh` compares the two AST dumps after parsing. The case passes when that comparison exits with code 0; no golden file is stored in the repository.
- **Lists** (`test/test-lists/<suite>/`): `*-excluded.txt` and `*-ignored.txt` files, optionally for a specific build or platform configuration. Excluded cases are not run. Ignored cases are still selected and executed: a failure is reported as a known failure (`Ignored (known failures)`), a pass as `Ignored, but passed`. An ignored entry can carry an expected failure (`#<number> @@Failure: <text>@@` in the comment line above it, for example `#123 @@Failure: known@@`; the line has to start with `#`, a number, and whitespace). The default validator of the runner counts the entry as a known failure only when the failure of the run matches that text and reports a different failure as a new failure. The validators of `astchecker`, `parser`, `recheck`, and `srcdumper` do not compare the two, so a failed ignored entry of these suites is counted as a known failure whatever the failure is. For these suites, compare the failure output with the reason recorded in the list and record the outcome. Pass `--exclude-ignored-tests` to leave ignored cases out as well. The runner collects only these two kinds of lists; a case is added to a suite by placing it under the suite's `test-root`, not by editing a list.

Never update a golden file, an annotation, or an ignored list only to make a failing case pass. Record the intended behavior change first, then regenerate the expectation and review the difference.

## Pass Criteria

- **URunner suites**: the wrapper or ninja target exits with status 0 and the report shows no failed cases. Known failures and new failures are counted separately. Neither an excluded case nor an ignored case counts as a pass of the behavior that a change is verified for; an ignored case that passes is listed under `Ignored, but passed` and its reason is reviewed.
- **C++ unit tests**: every `<name>_gtests` target that ran reports all tests passed. Building a binary without running it is not a result.
- **Black-box targets**: the target exits with status 0.
- A zero-case selection, a suite skipped by a build guard, or a target missing from the build is a failed or blocked check and must be reported as such; it is never reported as passed.

## Reporting Results

Report one line for each item of the verification plan:

| Item | Evidence | Result | Missing |
|---|---|---|---|

- **Item**: the behavior under verification or the required check, as named in the selection rules.
- **Evidence**: the command, the cases that actually ran (for a filtered run, their count and IDs), and the stage that was reached: built, compiled and verified, or executed; for a case with an expected diagnostic, the phase that emitted it and whether the diagnostic is a warning or an error in that run.
- **Result**: `passed`, `failed`, `blocked`, `not covered`, or `partial`.
- **Missing**: what is still needed to close the item.

An item is `passed` only with the evidence that it requires: a runtime item needs executed assertions, a gtest item needs the tests that ran, and a suite item needs the full run. A target that is missing from the build, a filter that matched nothing, a build without a run, and a compile-only run lead to `blocked`, `not covered`, or `partial`, each with its cause. Credit only the assertions that were evaluated, including the early `Node` checks of a case. A diagnostic stops the compiler only when it counts as an error, and a warning counts as an error only when the options of the run raise warnings to errors (the `werror` sub-option of `--ets-warnings`, off by default). For a case with an expected diagnostic, record the phase that emitted it and whether the diagnostic is a warning or an error in that run. A warning passes for its text and position: it does not show that the input was rejected, that the later phases did not run, or that a transformation produced the expected output. An error passes for the rejection path of the phase that emitted it: an error from the checker means that the input reached none of the lowerings that follow it, and an error from a lowering means that the input reached that lowering. Mark every phase that the input never reached as `not covered`, and keep the item of a successful transformation `not covered` until a valid input has passed through the phase and its output was checked.

## Blocked Conditions

- `PANDA_WITH_TOOLCHAIN` is off, or the directory named by `ES2PANDA_PATH` does not exist: the build has no `es2panda` and none of the targets in this page. Provide the path (for example a link to `ets_frontend/ets2panda` at `runtime_core/static_core/tools/es2panda`, or `-DES2PANDA_PATH=<dir>`), re-run CMake, and report the checks run before that as blocked.
- `PANDA_WITH_TESTS` or `PANDA_REGRESSION_TESTS` is off, the build targets ARM32, or `PANDA_ARM64_TESTS_WITH_SANITIZER` is set: the corresponding targets are not registered. Report the checks as blocked.
- The `e2p_test_plugin_recheck` target is missing: `recheck` cannot run. Report the suite as blocked with the build configuration that removed the plugin directory.
- `$STATIC_BUILD_DIR/runner.sh` is absent: the build directory was configured with tests disabled (`PANDA_WITH_TESTS`), because the runner is generated only for builds with tests. Re-run CMake in `$STATIC_BUILD_DIR` with tests enabled.
- A suite reports every case as ignored: check the build configuration against the `*-ignored-*` lists before concluding anything about the compiler.
