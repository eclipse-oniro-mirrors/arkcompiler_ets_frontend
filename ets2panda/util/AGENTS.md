# Util Agent Guide

> Maintenance: When using an agent to modify code, any new code structure or functional feature must be reflected in this AGENTS.md in the same change.

Use this file for work under `util/` together with the repository-level `AGENTS.md`.

## 1. Core Metadata

| Attribute | Value |
|-----------|--------|
| **Name** | Util |
| **Purpose** | Shared infrastructure for the ets2panda front end: diagnostics and error recovery, configuration and options, paths and strings, AST builders, name mangling, plugins, and build helpers. |
| **Primary Language** | C++ (some scripts and config: YAML/Ruby/Python) |

## 2. Directory Layout

```
util/
├── diagnostic*.cpp, *.h, diagnosticEngine.*   # Diagnostics and engine
├── diagnostic/         # Diagnostic definitions and codegen (syntax/semantic/warning/fatal YAML + .erb)
├── options.*, options.yaml   # Compile option parsing, definition, and LSP in-place ArkTsConfig switch
├── arktsconfig.*           # ArkTS config
├── lspInternalAccess.h     # Internal friend accessors (LSP-only)
├── path.*, importPathManager.*   # Path and import path management
├── ustring.*, helpers.*, nameMangler.*   # Strings, helpers, name mangling
├── ast-builders/       # AST node builders (*Builder.h; used by parser/tests)
├── errorRecovery.*, recursiveGuard.h, bitset.*   # Error recovery and recursion guard
├── generateBin.*, es2pandaMacros.*, language.h   # Generation, macros, language enum
├── plugin.*, perfMetrics.*, dtoa_helper.*, eheap.*   # Plugin, perf, numeric, heap
└── Other utilities (doubleLinkedList.h, enumbitops.h, etc.)
```

## 3. Responsibilities

- **Diagnostics**: Unified error codes and messages; YAML under diagnostic/ is the single source of truth; templates generate C++ constants and messages.
- **Project and simultaneous inputs**. `Options::DetermineAtsExtension` selects ATS regardless of the positional input, rejects other explicit extensions and preserves `WasSetExtension()`. In normal and incremental simultaneous builds without `--extension`, `InitParseQueueForSimult` accepts direct inputs ending in `.ats` (including `.d.ats`) or `.etscache` and reports `UNKNOWN_EXT` for other suffixes. Declgen V1 supplies `.etscache` declarations extracted from dependency ABCs. Explicit `--extension ats` retains compatibility with legacy inputs.
- **Options and config**: options.yaml and arktsconfig drive command-line and project config; read by driver and all stages.
- **AST builders**: ast-builders/ provides typed, fluent AST construction to reduce manual node construction errors.
- **Shared utilities**: Paths, strings, name mangling, error recovery, and plugin interface are used by lexer, parser, checker, compiler, etc.
- **Dynamic interop analysis**: Dependency analysis reads configured static declarations. A missing dynamic declaration remains a non-parsed logical leaf, without reading the dynamic source; static importer compilation owns the missing-dependency diagnostic.
- **SDK declaration softlists**: Declaration-path regexes accept both `.d.ets` and `.d.ats` SDK declarations, as well as legacy `ets/static/` and relocated `ats/` SDK directory layouts.

## 4. Dependencies

- **Used by**: Nearly all ets2panda modules (lexer, parser, varbinder, checker, compiler, driver).
- **Depends on**: No other ets2panda front-end modules (only C++ stdlib and build/script environment).

## 5. Extending or Modifying

- **New diagnostic**: Add an entry in the appropriate YAML under diagnostic/, run the generator to update diagnostic.h/.cpp.
- **New option**: Define in options.yaml, parse and expose in options.cpp.
- **New AST builder**: Add *Builder.h under ast-builders/ following existing naming and style.

## 6. Cross-Repo Guardrails

- If util changes affect frontend behavior or diagnostics, keep them spec-aligned and avoid introducing ad-hoc diagnostics outside spec-defined behavior.
- Do not weaken review gates via util changes (tests required for behavior changes; no assertion-removal workarounds).

## 7. Build and Test

- Mandatory checks for `util/` changes, by the file that changed: the `util/` row in [ets2panda/AGENTS.md §7](../AGENTS.md#7-test-selection-rules).
- Commands, case selection, and pass criteria: [CMake-Registered Black-Box Targets](../TESTING.md#cmake-registered-black-box-targets) for the option checks and [C++ Unit Tests](../TESTING.md#c-unit-tests-gtests) for the gtest suites, both in `ets2panda/TESTING.md`.
