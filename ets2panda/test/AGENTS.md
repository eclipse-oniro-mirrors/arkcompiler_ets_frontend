# Frontend Tests Agent Guide

> Maintenance: When using an agent to modify code, any new code structure or functional feature must be reflected in this AGENTS.md in the same change.

Use this file for work under `test/` together with the repository-level `AGENTS.md`.

## 1. Core Metadata

| Attribute | Value |
|-----------|--------|
| **Name** | Frontend Tests |
| **Purpose** | Covers parser, compile-time diagnostics, runtime behavior, and regressions for frontend changes. |
| **Primary Language** | ETS test sources and Python runner tooling |

## 2. Test Placement Rules

- `test/ast/`: negative compile-time diagnostics and warning checks.
- `test/parser/ets/`: legacy parser tests; maintain existing tests, avoid extending for new behavior.
- `test/runtime/ets/`: runnable positive tests; must compile, verify, and execute.
- C++ module resolution, project configuration, and program lifecycle regressions belong in `test/unit/import_path_manager/`. Run `cmake --build . --target es2panda_module_resolution_tests` from the configured host static build directory to run this suite and the existing `arktsconfig-parser` tests (workflow and pass criteria: [ets2panda/TESTING.md](../TESTING.md#cmake-registered-black-box-targets)).

## 3. Mandatory Rules

- Every behavior change must include tests.
- Include minimal bug-report snippets with the fix whenever available.
- Keep tests minimal and focused to one root cause.
- Split tests when multiple error causes exist.
- Minimize fuzz-derived repros before landing.
- State expected results in the format of the suite that runs the case; see [Test Fixtures and Expected Outputs](../TESTING.md#test-fixtures-and-expected-outputs). A diagnostic negative case goes to `test/ast/` and carries inline annotations such as `/* @@? 19:17 Error <message> */` (`test/ast/parser/ets/AllowSequence.ats`), which the `astchecker` validator compares with the diagnostics that es2panda prints.
- For each behavior change, note the triggering input, the result to observe, the source of the expectation (specification, confirmed defect, or stable invariant), and the case location, and confirm that the assertion can tell the wrong behavior from the right one. A returned value cannot show a defect that leaves the value unchanged, such as a redundant generated class or a skipped second check: assert the artifact that changes, and add a runtime case when executable semantics are involved.
- Runnable tests must use `arktest.*` assertions.
- Positive tests must compile, verify, and execute (compile-only is for negative tests).
- Prefer `instanceof` for runtime type checks; use `typeof` only when validating `typeof` feature semantics.

## 4. Runtime-Error Repro Policy

If the original bug caused a runtime exception and the exception is still reachable, add a runnable test that reproduces and asserts that exception (for example `ClassCastError`, `NullPointerError`, `AbstractMethodError`).

## 5. Smart-Cast Testing Guidance

- Avoid tests that can be resolved purely at compile time.
- Use helper functions/lambdas to isolate runtime conversions and avoid hidden smart-cast shortcuts.

## 6. QA Suite Coordination

- Frontend contributors usually add tests in `test/ast` and `test/runtime/ets`.
- For QA-owned suites (CTS / functional suites), frontend contributors typically update skip-lists or enablement status rather than adding direct tests there.

## 7. Helpful Runner Command

Runner suites, C++ unit tests, case selection, and pass criteria are maintained in [ets2panda/TESTING.md](../TESTING.md); start with [URunner Suites](../TESTING.md#urunner-suites). The placement and mandatory rules in this file still apply when adding cases.
