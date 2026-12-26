# LSP Agent Guide

> Maintenance: When using an agent to modify code, any new code structure or functional feature must be reflected in this AGENTS.md in the same change.

Use this file for work under `lsp/` (and related `bindings/` LSP glue) together with the repository-level `AGENTS.md`.

## 1. Core Metadata

| Attribute | Value |
|-----------|--------|
| **Name** | LSP |
| **Purpose** | Language Server Protocol services for ArkTS/ETS/TypeScript, including navigation, diagnostics, and refactors. |
| **Primary Language** | C++ (`lsp/`) and TypeScript (`bindings/`) |

## 2. Cross-Component Rules

- When LSP changes require frontend semantic/compiler changes, follow root `AGENTS.md` hard gates (spec-first, tests required, no assertion removal).
- Keep parser/checker/lowering updates out of LSP unless the change genuinely belongs to compiler semantics.

## 3. Overview

The LSP module provides language services for ArkTS/ETS/TypeScript, including:
- Code completion
- Go to definition
- Find references
- Rename
- Code actions/refactors
- Signature help
- Quick info (hover)
- Diagnostics
- Formatting

The LSP functionality is split across two directories:
- **`lsp/`** - C++ implementation with LSP API
- **`bindings/`** - TypeScript/JavaScript Node.js bindings

## 4. Directory Structure

```
ets2panda/
├── lsp/                          # C++ LSP implementation
│   ├── include/                  # Public headers
│   │   ├── formatting/           # Formatting support
│   │   ├── refactors/            # Code refactor actions
│   │   ├── register_code_fix/    # Auto-generated code fixes
│   │   ├── code_fixes/           # Code fix types
│   │   └── services/             # Service utilities
│   ├── src/                      # Implementation files (.cpp)
│   │   ├── formatting/
│   │   ├── refactors/
│   │   ├── register_code_fix/
│   │   └── services/
│   ├── CMakeLists.txt            # CMake build configuration
│   ├── BUILD.gn                  # GN build configuration
│   ├── code_fix_register.h.erb   # Code fix template
│   └── code_fix_register.rb      # Code fix generator script
│
├── bindings/                     # Node.js bindings
│   ├── src/                      # TypeScript source
│   │   ├── common/               # Common utilities
│   │   ├── generated/            # Generated bindings
│   │   └── lsp/                  # LSP-specific implementations
│   │       ├── lsp_helper.ts     # Main LSP helper class
│   │       ├── lspNode.ts        # LSP node types
│   │       ├── generateArkTSConfig.ts
│   │       ├── generateBuildConfig.ts
│   │       └── index.ts
│   ├── native/                   # Native C++ bindings
│   │   └── src/
│   │       └── lsp.cpp           # Node.js API implementation
│   ├── test/                     # Binding tests
│   │   ├── testcases/            # Test case files
│   │   └── e2e/                  # Expected results and run tests
│   ├── package.json
│   └── tsconfig.json
│
└── test/unit/lsp/                # C++ unit tests (GTest)
    ├── CMakeLists.txt            # Test suite definitions
    ├── get_completions.cpp       # Completion tests
    ├── get_definition_at_position_test.cpp
    ├── find_references_test.cpp
    ├── formatting_test.cpp
    ├── quick_info_test.cpp
    ├── refactor_extract_symbol_test.cpp
    ├── lsp_rename_test.cpp
    └── ... (100+ test files)
```
## 5. Development Process

### 5.1 Adding a New LSP Method
1. Add C++ implementation in `lsp/src/` with header in `lsp/include/`
2. Add C wrapper in `lsp/src/api.cpp`
3. Update `lsp/include/api.h` if external access needed (append new slots to `LSPAPI` and gate via `HasLspCapability`, e.g. `SwitchArkTsConfig` / `"switchArkTsConfig"` for in-place `Options` config switching — a transitional design while `ets2panda` lacks a shared read-only stdlib/SDK base across isolated per-config Contexts; callers sharing one context must not bind the same virtual dependency key to conflicting declaration files across modules)
4. Update `lsp/CMakeLists.txt` with new source file
5. Update `lsp/BUILD.gn` with new source file
6. Update `test/unit/lsp/CMakeLists.txt` with new test file
7. Add native binding in `bindings/native/src/lsp.cpp`
8. Add TypeScript node type in `bindings/src/lsp/lspNode.ts` if needed
9. Add TypeScript declaration in `bindings/src/common/Es2pandaNativeModule.ts`
10. Add TypeScript implement in `bindings/src/lsp/lsp_helper.ts`
11. Add bindings test in `bindings/test/e2e` and `bindings/test/testcases`


## 6. Build

### 6.1 Build the LSP module

```bash
# Full build
cmake --build {cmake-build-dir}
```

### 6.2 Build Bindings
```bash
cd bindings

npm install

npm run run
```

### 6.3 Code Generation

Code fix registration is auto-generated during build:

```bash
# Input files (YAML diagnostics)
util/diagnostic/syntax.yaml
util/diagnostic/semantic.yaml
util/diagnostic/warning.yaml
util/diagnostic/fatal.yaml

# Template
code_fix_register.h.erb

# Ruby script
code_fix_register.rb

# Output (generated during build)
${GENERATED_DIR}/code_fix_register.h
```

## 7. Code Fix Registration

Code fixes are auto-generated from diagnostic YAML files via `code_fix_register.rb`:
- Input: YAML files in `util/diagnostic/`
- Template: `code_fix_register.h.erb`
- Output: Generated registration code in `${GENERATED_DIR}`

To add a new code fix:
1. Add entry to appropriate diagnostic YAML (syntax.yaml, semantic.yaml, etc.)
2. Implement fix in `src/register_code_fix/`
3. Rebuild to generate registration code

## 8. Test

Review the diff to identify affected behavior. Before submission, build the
affected target and run the relevant tests below. For test-only changes, run
the changed case and a nearby related case under the root rule.

| Change | Verification before submission |
| --- | --- |
| Any change under `ets2panda/lsp/include/` or `ets2panda/lsp/src/` | [Native GTest](TESTING.md#native-gtest), [Bindings unit tests](TESTING.md#bindings-unit-tests), and [Bindings E2E](TESTING.md#bindings-e2e) |
| `ets2panda/lsp/CMakeLists.txt`, `code_fix_register.h.erb`, or `code_fix_register.rb` | [Native GTest](TESTING.md#native-gtest) for the affected API or scenario |
| `ets2panda/lsp/BUILD.gn` or shared GN wiring for the native LSP targets | [LSP GN build](TESTING.md#gn-build-check) and relevant [Native GTest](TESTING.md#native-gtest) |
| `ets2panda/test/unit/lsp/` GTest sources, shared helpers, or GTest registrations in CMake | Run the changed or affected [Native GTest](TESTING.md#native-gtest). Use its registration and linked sources to identify the target. |
| `ets2panda/test/unit/lsp/benchmark/` or the benchmark-only branch of the shared build graph | [LSP benchmarks](TESTING.md#lsp-benchmarks) when investigating or validating performance. A diff that also changes a GTest or LSP production path retains the corresponding checks above. |
| Shared frontend sources, CMake, or diagnostics YAML consumed by LSP | Follow the diff to the affected LSP sources, generated code fixes, or registered tests and apply the matching rule above. Also follow rules for other affected frontend consumers. |
| `ets2panda/bindings/` implementation, builds, tests, or fixtures | Apply the [bindings verification rules](../bindings/AGENTS.md#5-build-and-verification) and merge their checks with those for any C++ LSP paths affected by the same diff. |

Bindings E2E and expected-results checks require a compatible SDK. If the SDK
or a resource required by a selected case is missing, keep the check in the
verification plan and report it as blocked. The documented mock-only bindings
unit cases can run separately without an SDK. For changes to fixture data,
use the [shared fixture lookup](TESTING.md#selecting-tests-for-shared-fixtures)
to identify the affected runner methods and Jest suites.

For reference and index changes, cover affected cross-file, deleted-file,
incremental update, and external-program behavior. Exercise single-fix and
fix-all for code-fix changes. For formatting changes, cover document, range,
and after-keystroke formatting. Module-wide full-regression triggers,
additional GN product and SDK variants, and external IDE, device, or dedicated
CI requirements need maintainer confirmation.

## 9. Code Check

Aim to check the code style and detect potential bugs.
```bash
# Check modified files
python {arkcompiler-dir}/runtime_core/static_core/scripts/clang-tidy/clang_tidy_check.py {arkcompiler-dir}/runtime_core/static_core {cmake-build-dir} --filename-filter '{modified-file1}|{modified-file2}|...'

# Format modified files
bash {arkcompiler-dir}/runtime_core/static_core/scripts/code_style/run_code_style_tools.sh {modified-file}
```

## 10. Exception Boundary (`LspApiGuard`)

All 74 exported function pointers in `LSPAPI g_lspImpl` (`lsp/src/api.cpp`) are wrapped by `LspApiGuard` / `LspExceptionFallback` (`lsp/include/lsp_api_guard.h`) so that C++ exceptions (including `std::exception` thrown by `Type::As*()` casts on `TypeError` and unknown exceptions) never cross the `extern "C"` / NAPI boundary.

When an exception is caught, `LspApiGuard` logs `ERROR` with the instantiated API signature (`__PRETTY_FUNCTION__` / `__FUNCSIG__`) and returns the fallback sentinel value for the return type:

| Return Type | Fallback Value |
| --- | --- |
| Pointers (`es2panda_AstNode *`, `TextSpan *`, etc.) | `nullptr` |
| Containers / `std::string` / `std::unique_ptr` | Empty / `nullptr` |
| `bool` | `false` |
| `int` | `-1` |
| `TextSpan` | `TextSpan(0, 0)` |
| `LineAndCharacter` | `LineAndCharacter(0, 0)` |
| `TokenTypeInfo` | `TokenTypeInfo("", "")` |
| `RenameInfoType` | `RenameInfoFailure(false, "You cannot rename this element.")` |
| `FormatContext` | Default empty `FormatCodeSettings` / `RulesMap` |
| `size_t` / `uint64_t` / `std::pair` | `0` / `{0, 0}` |

> Callers must not interpret `0` / `{0, 0}` from `size_t`, `uint64_t`, or `std::pair` APIs as a guaranteed valid offset or symbol ID after an `Unhandled ... exception` error log.

## 11. Key Dependencies

C++ LSP module:
- `ir/astNode.h` - AST node hierarchy
- `checker/types/type.h` - Type system
- `public/es2panda_lib.h` - Public compiler API
- `util/eheap.h` - Arena allocator

TypeScript bindings:
- Node.js N-API
- TypeScript compiler API
- @types/node
