# Agent Guide Index

All paths are relative to the ets_frontend repository root. Start with the repository `AGENTS.md`, select the compiler route, and load the closest guide. This index records existing files; it does not make assistant-specific context override repository policy.

## Nested guides

| Guide | Scope |
|---|---|
| `arkguard/AGENTS.md` | `arkguard/` |
| `es2panda/AGENTS.md` | `es2panda/` |
| `es2panda/aot/AGENTS.md` | `es2panda/aot/` |
| `es2panda/binder/AGENTS.md` | `es2panda/binder/` |
| `es2panda/compiler/AGENTS.md` | `es2panda/compiler/` |
| `es2panda/ir/AGENTS.md` | `es2panda/ir/` |
| `es2panda/lexer/AGENTS.md` | `es2panda/lexer/` |
| `es2panda/parser/AGENTS.md` | `es2panda/parser/` |
| `es2panda/scripts/AGENTS.md` | `es2panda/scripts/` |
| `ets2panda/AGENTS.md` | `ets2panda/` |
| `ets2panda/aot/AGENTS.md` | `ets2panda/aot/` |
| `ets2panda/arkts_bindings/AGENTS.md` | `ets2panda/arkts_bindings/` |
| `ets2panda/ast_verifier/AGENTS.md` | `ets2panda/ast_verifier/` |
| `ets2panda/bindings/AGENTS.md` | `ets2panda/bindings/` |
| `ets2panda/checker/AGENTS.md` | `ets2panda/checker/` |
| `ets2panda/cmake/AGENTS.md` | `ets2panda/cmake/` |
| `ets2panda/compiler/AGENTS.md` | `ets2panda/compiler/` |
| `ets2panda/compiler/core/AGENTS.md` | `ets2panda/compiler/core/` |
| `ets2panda/compiler/lowering/AGENTS.md` | `ets2panda/compiler/lowering/` |
| `ets2panda/declgen_ets2ts/AGENTS.md` | `ets2panda/declgen_ets2ts/` |
| `ets2panda/docs/AGENTS.md` | `ets2panda/docs/` |
| `ets2panda/driver/AGENTS.md` | `ets2panda/driver/` |
| `ets2panda/driver/interop_toolkits/common/AGENTS.md` | `ets2panda/driver/interop_toolkits/common/` |
| `ets2panda/driver/interop_toolkits/declgen/AGENTS.md` | `ets2panda/driver/interop_toolkits/declgen/` |
| `ets2panda/driver/interop_toolkits/dependency-resolver/AGENTS.md` | `ets2panda/driver/interop_toolkits/dependency-resolver/` |
| `ets2panda/driver/interop_toolkits/gluegen/AGENTS.md` | `ets2panda/driver/interop_toolkits/gluegen/` |
| `ets2panda/evaluate/AGENTS.md` | `ets2panda/evaluate/` |
| `ets2panda/ir/AGENTS.md` | `ets2panda/ir/` |
| `ets2panda/lexer/AGENTS.md` | `ets2panda/lexer/` |
| `ets2panda/linter/AGENTS.md` | `ets2panda/linter/` |
| `ets2panda/lsp/AGENTS.md` | `ets2panda/lsp/` |
| `ets2panda/parser/AGENTS.md` | `ets2panda/parser/` |
| `ets2panda/public/AGENTS.md` | `ets2panda/public/` |
| `ets2panda/scripts/AGENTS.md` | `ets2panda/scripts/` |
| `ets2panda/staexpr2abc/AGENTS.md` | `ets2panda/staexpr2abc/` |
| `ets2panda/test/AGENTS.md` | `ets2panda/test/` |
| `ets2panda/util/AGENTS.md` | `ets2panda/util/` |
| `ets2panda/varbinder/AGENTS.md` | `ets2panda/varbinder/` |
| `legacy_bin/AGENTS.md` | `legacy_bin/` |
| `merge_abc/AGENTS.md` | `merge_abc/` |
| `test/AGENTS.md` | `test/` |
| `test262/AGENTS.md` | `test262/` |

## Companion context files

These files are companion notes for the same component scope. Read the corresponding AGENTS first; resolve any conflict using repository instructions rather than assuming these files have higher priority.

| Companion file | Primary guide |
|---|---|
| `ets2panda/checker/CLAUDE.md` | `ets2panda/checker/AGENTS.md` |
| `ets2panda/compiler/core/CLAUDE.md` | `ets2panda/compiler/core/AGENTS.md` |
| `ets2panda/compiler/lowering/CLAUDE.md` | `ets2panda/compiler/lowering/AGENTS.md` |
| `ets2panda/lexer/CLAUDE.md` | `ets2panda/lexer/AGENTS.md` |
| `ets2panda/linter/CLAUDE.md` | `ets2panda/linter/AGENTS.md` |
| `ets2panda/lsp/CLAUDE.md` | `ets2panda/lsp/AGENTS.md` |
| `ets2panda/parser/CLAUDE.md` | `ets2panda/parser/AGENTS.md` |
| `ets2panda/public/CLAUDE.md` | `ets2panda/public/AGENTS.md` |
| `ets2panda/util/CLAUDE.md` | `ets2panda/util/AGENTS.md` |
| `ets2panda/varbinder/CLAUDE.md` | `ets2panda/varbinder/AGENTS.md` |

## Detailed procedures

| Document | Scope |
|---|---|
| `docs/knowledge/Build_Environment.md` | Shared path variables, working directories, and the static-toolchain CMake/Ninja recipe |
| `docs/knowledge/ES2Panda_Testing.md` | Complete dynamic frontend test procedure |
| `es2panda/TESTING.md` | Dynamic frontend suite entry: commands, case selection, pass criteria |
| `ets2panda/TESTING.md` | Static frontend (es2panda compiler) test execution: build, suites, case selection, pass criteria |
| `arkguard/TESTING.md` | ArkGuard build prerequisites, engine unit/grammar/combination suites, case selection, pass criteria, benchmarks, and sibling ACE consumer verification |
| [LSP verification rules](../../ets2panda/lsp/AGENTS.md#8-test) | Required C++ LSP checks and regression triggers |
| [Bindings verification rules](../../ets2panda/bindings/AGENTS.md#5-build-and-verification) | Bindings implementation, builds, test runners, and fixture ownership |
| [LSP testing guide](../../ets2panda/lsp/TESTING.md) | Static frontend LSP test selection and execution |

## Maintenance

When adding, removing, or moving a guide or companion file, update this index and the relevant task/path route in the same change.
