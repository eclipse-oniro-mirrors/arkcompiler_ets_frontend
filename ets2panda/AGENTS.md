# ets2panda Frontend Agent Guide

> Maintenance: When using an agent to modify code, any new code structure or functional feature must be reflected in this AGENTS.md in the same change.

This file defines repository-wide rules for AI/code agents working in `ets2panda`.
Use it together with the closest component-level `AGENTS.md`; when rules differ, the closest component guide applies for that scope.

## 1. Spec-First Policy

- Latest technical preview release feed: <https://gitcode.com/igelhaus/arkcompiler_runtime_core/releases/>.
- For frontend changes, a behavior is considered "in spec" only if it is described in the latest technical preview specification.
- Tests, apps, and legacy behavior are not accepted as rationale when they conflict with the spec.
- If spec and implementation diverge, report the inconsistency and avoid speculative behavior.

## 2. Hard Review Gates

The patch is blocked if any of the following is true:

- No tests are included for behavior changes.
- The patch implements a feature that is not in the spec.
- Existing assertions are removed (`ES2PAND_ASSERT`, `arktest.assert*`, similar).

## 3. Reviewer Checklist

- Keep frontend behavior strictly aligned with the spec; avoid introducing ad-hoc compile-time errors beyond spec-defined behavior.
- Avoid hard-coded AST/type pattern checks (`Is<Node>`, `Is<Type>`) unless a spec rule explicitly requires them.
- Prefer file-local `static`/private helpers over growing large public class interfaces.
- Avoid introducing new state flags and workaround enums when a type-relation or lowering-based design is possible.
- Include tests that fully cover each behavior change.

## 4. Core Engineering Rules

- Do not manage memory with explicit `new` / `delete`.
  - Use `std::*` containers for local structures.
  - Use arena allocation for compiler-owned objects.
- Do not bloat public interfaces when a file-local `static` helper is enough.
- Do not hardcode type names (`"escompat.Record"`, etc.) or compare types by pointers.
- Use `TypeRelation` APIs (`IsSupertypeOf`, `IsIdenticalTo`, ...) for type logic.
- Do not introduce new state flags (`CheckerStatus`, `AstNodeFlags`, `ETSObjectFlags`, ...).
- Treat frontend structures as immutable unless explicitly designed otherwise.
  - Checker and binder must not mutate AST shape.
  - Checker may only set type/variable metadata and must not create or rewrite AST structure.
  - Structural changes belong in lowering phases.
- Plugin API changes must stay minimal and intentional.
  - Avoid bloating plugin API when existing API can express the feature.
  - Any change in `public/es2panda_lib.h` must be accompanied by corresponding updates in `public/es2panda_lib.idl.erb`.

Project and simultaneous builds accept only ATS as the language option. The build driver passes `--extension ats` for compilation and declaration generation unless `isStrictMode` is true and `frameworkMode` is not true. Strict simultaneous builds also accept `.etscache` inputs for Declgen V1.

## 5. Debugging Aids

- AST dump: `node->DumpEtsSrc()`.
- Type dump: `type->ToString()`.
- Signature dump: `sig->ToString()`.
- Dump source after a specific phase with `--dump-ets-src-after-phases=<PhaseName>`.
- Useful local tools: `ark_disasm` and `ark_asm` (build with `ninja ark_disasm` / `ninja ark_asm`; roundtrip may be incomplete in some cases).

## 6. Build and Smoke Commands

Build targets, the runner wrapper, and a compile, verify, and run check: [TESTING.md](TESTING.md#environment-and-build) and [Smoke Commands](TESTING.md#smoke-commands). Validate the path variables with `docs/knowledge/Build_Environment.md` first.

## 7. Test Selection Rules

Documentation-only changes: check paths, flags, symbols, command sources, links, and anchors. Case-only edits: run the changed case and a neighbouring case, and confirm that the target case was selected. Build, registration, filter, or runner changes: confirm that the target is found, built, and executed, and that hits, zero hits, and wrong input are handled. Cases or expected files changed together with compiler code: run the changed cases and the row of the changed directory, and confirm that each changed expected file belongs to a case that ran.

For compiler code, follow [Plan the Verification](TESTING.md#plan-the-verification). Run a suite item in full; meet an affected-cases item with a case for each affected behavior.

| Changed directory | Mandatory before submission | Additional when |
|---|---|---|
| `lexer/` | `parser` suite | |
| `parser/` | `parser` + `astchecker` suites; affected `ets-runtime` cases | A parser bug let an invalid AST pass verification: update `ast_verifier/` in the same patch (`parser/AGENTS.md`) |
| `varbinder/` | `parser` + `astchecker` + `ets-runtime` suites | |
| `checker/` | `astchecker` + `ets-runtime` suites; relevant CTS cases | |
| `ir/` (new or modified AST node) | `parser` + `astchecker` + `ets-runtime` + `ets-cts` suites; AST verifier cases and the invariants in `test/unit/public/` | Other consumers of the node: dump structure, source ranges, bindings, and runtime behavior are separate acceptance gates (`ir/AGENTS.md`). `ir/obfuscationNameCache.*`: the name cache gtest ([Utility Change Targets](TESTING.md#utility-change-targets)) |
| `compiler/lowering/` | Lowering gtests in `test/unit/lowerings/`; the `astchecker` suite (diagnostic regression, `compiler/AGENTS.md` §5); affected `ets-runtime` cases | The change alters what a phase produces: a valid input that reaches the phase and an assertion on that output, with phase, input, and assertion recorded. Generated output changes: the risk below |
| `compiler/core/` and other code generation under `compiler/` | `ets-runtime` suite | Register allocation: `reg_allocator` gtest. Codegen: matching runtime/verifier cases and bytecode or target-version comparisons (`compiler/AGENTS.md` §5) |
| `ast_verifier/` | AST verifier gtests (`ast_verifier_test_*`, group `qemu_excluded_gtests`) | The verifier runs in every debug-build compile (`ast_verifier/AGENTS.md` §4): also run the suite of the stage whose output the changed invariant checks |
| `public/` (C API or plugin interface) | Build `gen_api` and `es2panda-public`; public gtests in `es2panda_gtests`; `es2panda-plugin-test`. Neither test replaces the other (`public/AGENTS.md`) | `es2panda_lib.h` or `es2panda_lib.idl.erb` changes: `compare_manual_capi_and_idl` |
| `util/` | The target that matches the changed code ([Utility Change Targets](TESTING.md#utility-change-targets)); any other change follows the row of the stage whose behavior changed | |
| `aot/` | `es2panda_tests_options` + smoke commands | Compilation flow changes: the parser and runtime suites and the public and plugin tests (`aot/AGENTS.md`) |

`evaluate/` has no active automated test: `test/unit/plugin/test_evaluate_expression.cpp` is commented out of its registration. Follow `evaluate/AGENTS.md` §5 and report the gap together with the change.

A change in any directory adds a check when it carries a listed risk:

| Risk | Add | Why a compile and run cannot show it |
|---|---|---|
| An already checked AST reaches the checker again (a plugin, or a transformation followed by a re-check) | [`recheck`](TESTING.md#urunner-suites), or a plugin case that covers the original input; compare the error state or structure after the second check | The first check succeeds either way |
| Source output, re-parsing, or the AST round trip changes | [`srcdumper`](TESTING.md#urunner-suites): the AST of the input against the AST of its re-compiled source dump | Both programs can compile while structure is lost |
| Lowering, emission, register allocation, or target-version selection changes the generated output | Generated classes, instructions, target version, or verifier constraints; an executed runtime case when executable semantics are involved | The final value can stay the same |
| A diagnostic changes, or a transform before `ResolveIdentifiers` changes `--dump-ast` | The affected `parser` cases, selected by diagnostic number, syntax, and input ([Selecting Cases](TESTING.md#selecting-cases)); the whole suite when the range cannot be bounded | The program still compiles and runs; only the stored output differs |

An `ets-runtime` item requires the `panda-int` workflow, which executes the cases. A change to a contract shared by stages adds the `ets-cts` suite, even for a single directory. When no relevant CTS case exists or the suite cannot run, record that.

Commands, pass criteria, and reporting: [TESTING.md](TESTING.md).

## 8. Test Placement

- Negative compile-time diagnostics: `test/ast/`.
- Legacy parser tests (maintain only): `test/parser/ets/`.
- Runnable positive tests with `arktest.*` assertions: `test/runtime/ets/`.
- C++ import path manager and ArkTsConfig regressions: `test/unit/import_path_manager/`.

## 9. Test Design Notes

- Keep tests minimal and focused on one root cause.
- Add runnable positive tests for runtime/verifier regressions when the original bug manifested at runtime.
- Prefer `instanceof` for runtime type checks; use `typeof` only when the feature under test is `typeof` itself.
- Avoid test patterns that can be folded by compile-time smart-cast behavior; use helper functions/lambdas to isolate runtime behavior.

## 10. Component Guides

The interop Declgen CLI separates Add/Generate/Clean workflows, declaration and cache management abilities, and worker/storage infrastructure; see its [package guide](driver/interop_toolkits/declgen/AGENTS.md#5-architecture). [Declgen tests](driver/interop_toolkits/declgen/TESTING.md) mirror `src/` and `legacy/` separately.

Read the closest `AGENTS.md` for the rules of that scope. The inventory of component and companion guides is [docs/knowledge/Guide_Index.md](../docs/knowledge/Guide_Index.md); test execution: [TESTING.md](TESTING.md).

## 11. Additional Docs

- Onboarding guide: `docs/frontend-onboarding.md`
- Documentation index: `docs/README.md`
