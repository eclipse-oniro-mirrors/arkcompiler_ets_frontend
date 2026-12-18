# declgen_ets2ts Module

> Maintenance: When using an agent to modify code, any new code structure or functional feature must be reflected in this AGENTS.md in the same change.

Before planning or editing, read `docs/knowledge/ets2panda/DeclGen_ETS2TS_Knowledge_Base.md` (repository-relative) and follow the root verification/evidence rules.

**Name**: declgen_ets2ts
**Purpose**: Generates TypeScript declaration files (.d.ets) and glue code (.ets) from ArkTS/ETS source, enabling TypeScript ecosystem interoperability. Also provides isolated validation mode for high-performance, non-global type checking.
**Primary Language**: C++

## 1. Directory Structure

```
declgen_ets2ts/
├── declgenEts2Ts.h               # Core generation engine (TSDeclGen class)
├── declgenEts2Ts.cpp             # Implementation
├── isolatedDeclgenChecker.h        # Isolated mode validator header
├── isolatedDeclgenChecker.cpp      # Isolated mode validation implementation
├── main.cpp                       # CLI entry point
├── CMakeLists.txt                 # CMake build configuration
├── BUILD.gn                       # GN build configuration
├── declgen_ets2ts_error.yaml      # Error definitions
├── declgen_ets2ts_warning.yaml    # Warning definitions
└── isolated_declgen.yaml           # Isolated mode config
```

Tests live outside this directory in `ets2panda/test/unit/declgen/` — see **Testing** below.

## 2. Architecture

### 2.1 Generation Pipeline

The declaration generator operates on a Program AST after it reaches the CHECKED state:

1. **Global Descriptor Initialization** - Initialize ETSGLOBAL for runtime interoperability
2. **Dependency Collection** - Traverse AST to collect all type dependencies
3. **Glue Code Import Collection** - Collect runtime imports needed for glue code
4. **Declaration Generation** - Generate class, interface, and type alias declarations
5. **Export Generation** - Generate export statements
6. **Module Initialization** - Generate init module calls for glue code
7. **Import Generation** - Generate import statements (last for proper ordering)

### 2.2 Key Components

**TSDeclGen Class**
- Main engine for generating TypeScript declarations and glue code
- Handles AST traversal and TypeScript syntax emission
- Maintains dependency tracking (dependencySet_, importSet_, exportSet_)
- Supports UI and local annotations for ArkTS components

**IsolatedDeclgenChecker Class**
- Validates code is "declaration-ready" without full global symbol table
- Enables high-performance isolated validation mode
- Enforces explicit type annotations for properties, parameters, and functions

**CLI Entry Point**
- Command-line tool for standalone declaration generation
- Integrates with es2panda library for parsing and checking

## 3. Running the Tool

```bash
declgen_ets2ts [OPTIONS] [input]

Options:
  --export-all              Treat all top-level statements as exported
  --output-dets=[FILE]      Path to output .d.ets declaration file
  --output-ets=[FILE]       Path to output .ets glue code file
  --help                    Print usage information
```

## 4. Testing

Tests for this module do **not** live in this directory. They are registered in
`ets2panda/test/unit/declgen/` (see that directory's `CMakeLists.txt`) and run through the
**CMake/Ninja standalone build of `runtime_core/static_core`**, not through `./build.sh`
(the GN/hb route has no targets for these tests; it only compiles the `declgen_ets2ts`
executable as a product component).

### Test suites

| Suite | Ninja target | Content | CI-gated |
|---|---|---|---|
| Plugin tests | `declgen-ets2ts-plugin-test` | 20 golden-file tests (11 full-mode in `test/unit/declgen/ets2ts/`, 9 isolated-mode in `test/unit/declgen/ets2ts_isolated/`); each compiles an `.ets` input, generates `.d.ets` via the public C API, and byte-compares it with `*-expected.txt` | Yes (`es2panda_tests`) |
| Name cache | `declgen-ets-test_namecache` | `--generate-decl:nameCachePath` output vs `test/declgen/namecache-expected.json` | Yes (`es2panda_tests`) |
| TS orchestration | `npm run test:static:ut` | Jest unit tests for the TS driver layer (`driver/interop_toolkits/declgen/src/static/`); pure TS, no C++ build needed | Separate npm CI |

> **Do not run `declgen-ets-test`.** That legacy target (cases in `test/unit/declgen/ets/`)
> is unmaintained: it is not CI-gated and its expected files have drifted from current
> behavior (`constructor();` no longer emitted, import alias format changed, `package`
> keyword deprecated), so its failures are not actionable. Use `declgen-ets2ts-plugin-test`
> as the source of truth.

### Prerequisites (C++ tests)

- Sibling checkout `arkcompiler/runtime_core` with the symlink
  `runtime_core/static_core/tools/es2panda -> ../../../ets_frontend/ets2panda` in place.
- A configured build directory: use the shared recipe in `docs/knowledge/Build_Environment.md` §5
  (CMake configure, target set, freshness rules — linked instead of duplicated here), adding this
  module's flag:
  `-DPANDA_ETS_INTEROP_JS=OFF` — frontend tests do not need interop, and OFF also works around
  a known workspace mismatch where foundation/arkui/napi headers are older than runtime_core
  (missing `napi_ref_get_heap_object_address`).

First build is large (the `es2panda` target chains `etsstdlib` → `verifier` → runtime).
Incremental runs after editing frontend code take minutes.

### Freshness check: what needs rebuilding before tests

Unlike the TS packages under `driver/`, this module has no manually-assembled artifact
layers: ninja's dependency graph tracks everything (this directory's sources, the test
cases in `test/unit/declgen/`, and upstream `ets2panda` components). The freshness check
is therefore a dry-run, not mtime bookkeeping:

```bash
B=<workspace>/arkcompiler/runtime_core/static_core/build

# 1. Prerequisite symlink (build/tests fail outright if it is missing):
ls -l $B/../tools/es2panda   # must point to ../../../ets_frontend/ets2panda

# 2. Dry-run: any Compiling/Linking step = rebuild needed (then run the real command;
#    the dry-run only predicts how long the rebuild will take)
ninja -C $B -n declgen-ets2ts-plugin-test declgen-ets-test_namecache \
  | grep -E 'Compiling|Linking' && echo "REBUILD NEEDED"
```

Rules and traps:

- Dry-run staleness semantics (shared): `Re-checking globbed directories` is routine and never a
  signal; but if the dry-run schedules `Re-running CMake`, the plan is truncated at that step and
  "no compile steps" is NOT freshness evidence — run the real ninja target. See
  `docs/knowledge/Build_Environment.md` §5.
- There is no "stale dist" state to forget here (compare `driver/build_system`'s
  `build-tools/` copy layer or the interop_toolkits sibling `dist/` chain): just run the
  real ninja target; ninja rebuilds automatically from any relevant source change.
- `declgen-ets2ts-plugin-test` is an `add_custom_target`: even when nothing needs
  compiling, the real invocation re-runs all 20 tests (compile-level incrementality
  still applies). Zero build steps in the dry-run therefore never means "tests skipped".
- Cross-check with git: `git -C <ets_frontend> status --porcelain -- ets2panda/declgen_ets2ts ets2panda/test/unit/declgen`
  — clean tracked files mean the dry-run should show no build steps.
- Editing the test registration (`test/unit/declgen/CMakeLists.txt`) requires re-running
  `cmake .` in the build directory (the `Re-running CMake` step covers most other cases).
- TS-side freshness (the `driver/interop_toolkits/declgen` orchestration layer that calls
  this engine via bindings) is a separate chain — see that package's AGENTS.md.

### Running the tests

From the build directory (`<workspace>/arkcompiler/runtime_core/static_core/build`):

```bash
ninja declgen-ets2ts-plugin-test      # primary suite; must be green before submitting
ninja declgen-ets-test_namecache
ninja es2panda_tests                  # full frontend umbrella (includes the two above)

# Single test (target name = declgen-ets2ts-plugin-test-expected[-isolated]-<ets-file-stem>):
ninja declgen-ets2ts-plugin-test-expected-test_ets2ts_ui_decorator
ninja declgen-ets2ts-plugin-test-expected-isolated-test_ets2ts_isolated_enum
```

Behavior notes:
- `declgen-ets2ts-plugin-test` uses `add_custom_target`: every invocation re-runs all 20 tests
  (compile-level incrementality still applies).

### Manual single-test run (debugging)

```bash
B=<workspace>/arkcompiler/runtime_core/static_core/build
SRC=<repo>/ets2panda/test/unit/declgen
cd /tmp && mkdir -p declgen-debug && cd declgen-debug   # artifacts land in CWD

LD_LIBRARY_PATH=$B/lib \
  $B/tools/es2panda/test/unit/declgen/test_ets2ts_declgen \
  $B/bin/es2panda --extension=ats --ets-unnamed --output=out.abc \
  $SRC/ets2ts/test_ets2ts_ui_decorator.ets

diff test_ets2ts_ui_decorator.d.ets $SRC/ets2ts/test_ets2ts_ui_decorator-expected.txt
```

Semantic errors such as `'Component' is not an annotation` are expected here (UI annotations
resolve only with runtime stubs); the test asserts only that the generated `.d.ets` matches.
Use `test_ets2ts_isolated_declgen` (no annotation generation) for isolated-mode cases.
CLI-only check (no test runner needed; same option the namecache test uses):

```bash
$B/bin/es2panda --generate-decl:enabled --generate-decl:path=/tmp/out.d.ets --opt-level=0 <input>.ets
```

### Reading results

All artifacts are written into `build/tools/es2panda/test/unit/declgen/`:
`<test>.out` (runner stdout/stderr, check this first on failure), `<test>.d.ets` (actual
output), `<test>.abc`.

### Adding a new test

1. Add `test/unit/declgen/ets2ts/my_case.ets` (minimal, one root cause; isolated-mode cases
   go to `ets2ts_isolated/` and must not rely on annotation generation).
2. Generate and review the golden file: run the case manually (see above), then save the
   output as `my_case-expected.txt` next to the input.
3. Register it in `test/unit/declgen/CMakeLists.txt` (`ETS2TS_TESTS` or
   `ETS2TS_ISOLATED_TESTS`), then re-run `cmake .` in the build directory and verify with
   `ninja declgen-ets2ts-plugin-test-expected-my_case`.

### TS-side orchestration tests (related but independent)

The production chain is `driver/interop_toolkits/declgen` (TS orchestration) →
`@es2panda/bindings` / SDK `libarkts.js` → this C++ engine; `executor.ts` calls the same
C API (`createTsDeclgen`, `generateTsDeclarationsAfterParsed/AfterCheck`,
`writeTsDeclarations`) that the CMake test runners exercise. The npm suites cover the
orchestration layer only (executor.ts itself is covered by cookbook/spec suites, not UT):

```bash
cd <repo>/ets2panda/driver/interop_toolkits/declgen
npm run test:static:ut     # 17 tests, pure TS, ~2s, no C++ build required
```

Change only C++ engine code → run the CMake suites; change only TS orchestration code →
run the npm suites; touch the boundary (bindings / `public/es2panda_lib.*`) → run both.

## 5. Dependencies

**Runtime:**
- es2panda-public - Public API
- es2panda-lib - Core compiler library
- arkassembler - Bytecode assembler
- arkbytecodeopt - Bytecode optimizer

**Used by**: es2panda compiler (declaration generation phase)

**Depends on**:
- checker (ETSChecker) - Type checking
- parser (Program AST) - AST structure
- util (diagnostics, options) - Utilities
- ir - Intermediate representation

## 6. Development Notes

### 6.1 Isolated Mode Validation

Isolated mode validates that code is ready for declaration generation without requiring a full global symbol table. This enables:
- High-performance validation for large codebases
- Incremental checking without full recompilation
- Early error detection before full type checking

**Validation Rules:**
- Public properties must have explicit type annotations
- Function parameters must have explicit type annotations
- Functions must have explicit return type annotations (inference from return statements supported)
- Only const arrays (literals) can be inferred
- Default exports cannot be inferred, must have explicit types

### 6.2 Error Handling

Errors and warnings are defined in YAML files:
- `declgen_ets2ts_error.yaml` - Declaration generation errors
- `declgen_ets2ts_warning.yaml` - Declaration generation warnings
- `isolated_declgen.yaml` - Isolated mode validation errors
