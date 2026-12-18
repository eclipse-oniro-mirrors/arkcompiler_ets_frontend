# Build and Test Path Variables

All AGENTS and knowledge-base command recipes use the following path contract. Set applicable variables in your shell to actual absolute paths from the current checkout/build configuration before running a recipe. Do not paste a placeholder as a path or commit developer-specific settings.

| Variable | Meaning | Required evidence |
|---|---|---|
| `OH_ROOT` | OpenHarmony checkout containing `build.sh` and `arkcompiler/` | Checkout and frontend directory exist |
| `FRONTEND_BUILD_DIR` | Dynamic frontend output containing `es2abc` | Correct host/product/configuration |
| `STATIC_BUILD_DIR` | Configured static CMake/Ninja output | Correct compiler/runtime configuration |

## 1. Source root check

```bash
: "${OH_ROOT:?Set OH_ROOT to the absolute OpenHarmony checkout root}"
case "$OH_ROOT" in /*) ;; *) echo "OH_ROOT must be absolute" >&2; exit 1 ;; esac
test -f "$OH_ROOT/build.sh"
test -d "$OH_ROOT/arkcompiler/ets_frontend"
```

Do not proceed to build/test commands if any applicable path check fails. Run the following checks as well for the selected route. Before the first build, a target binary may not exist: validate the chosen output configuration, build it, then check the executable before running tests.

## 2. Dynamic frontend output check

```bash
: "${FRONTEND_BUILD_DIR:?Set FRONTEND_BUILD_DIR for the selected dynamic build}"
case "$FRONTEND_BUILD_DIR" in /*) ;; *) echo "FRONTEND_BUILD_DIR must be absolute" >&2; exit 1 ;; esac
test -x "$FRONTEND_BUILD_DIR/es2abc"
"$FRONTEND_BUILD_DIR/es2abc" --help
```

## 3. Static build output check

```bash
: "${STATIC_BUILD_DIR:?Set STATIC_BUILD_DIR to the configured static build}"
case "$STATIC_BUILD_DIR" in /*) ;; *) echo "STATIC_BUILD_DIR must be absolute" >&2; exit 1 ;; esac
test -f "$STATIC_BUILD_DIR/CMakeCache.txt"
```

A build directory existing is not proof it matches the source revision, host, runtime, or intended options. Check its configuration and artifacts. Use Ninja recipes only when that generator is configured.

## 4. Working directories

| Operation | Working directory / invocation |
|---|---|
| OpenHarmony build | `cd "$OH_ROOT"`, then `./build.sh` |
| Dynamic regression / Test262 | `cd "$OH_ROOT/arkcompiler/ets_frontend"` |
| Static CMake build | `cmake --build "$STATIC_BUILD_DIR"` |
| Static Ninja targets | `ninja -C "$STATIC_BUILD_DIR"` |
| Static runner | Absolute script path under `OH_ROOT`; configured runner environment required |
| npm build/tests | Named package directory under the frontend checkout |

Use route-specific guides for runtime libraries, SDKs, fixtures, target versions, and acceptance criteria. Recipes are parameterized on purpose: machine-specific paths stay local, and every recipe must validate its applicable inputs using sections 1–3 before execution.

## 5. Producing the static build directory (C++ toolchain recipe)

When no suitable `STATIC_BUILD_DIR` exists (section 3), configure and build one. This recipe is shared by every static-toolchain consumer — driver `build_system` e2e, `declgen_ets2ts` gtests, gluegen native tests, es2panda smoke runs — and those guides link here instead of duplicating it.

Workspace prerequisite: `runtime_core/static_core/tools/es2panda` must symlink to the ets_frontend `ets2panda` checkout (CMake resolves `ES2PANDA_PATH` through it); builds and tests fail outright when it is missing.

```bash
# STATIC_ROOT = the runtime_core static_core checkout; B = STATIC_BUILD_DIR
cmake $STATIC_ROOT -GNinja -DCMAKE_BUILD_TYPE=Debug \
  -DCMAKE_TOOLCHAIN_FILE=cmake/toolchain/host_clang_14.cmake -B $B
ninja -C $B ark_link public dependency_analyzer etsstdlib
```

- Produces `bin/{es2panda, dependency_analyzer, arktsconfig.json}`, `lib/` (including `lib/bindings/public.node`), and `plugins/ets/etsstdlib.abc`. An existing build dir works; rebuilds are incremental.
- Module test targets are documented in the corresponding module `AGENTS.md` (for example `es2panda_depanalyz_tests`, `declgen-ets2ts-plugin-test`, `declgen-ets-test_namecache`, `gluegen_unit_tests`, `gluegen_e2e_tests`) and can be added to the same ninja invocation.
- `declgen_ets2ts` test builds add `-DPANDA_ETS_INTEROP_JS=OFF` (rationale in its `AGENTS.md` §4).
- Notes: bindings are enabled unconditionally on Linux (`tools/es2panda/CMakeLists.txt`: `PANDA_TARGET_LINUX`), so `-DPANDA_TS_BINDINGS=ON` is ignored by this tree (harmless). `bin/arktsconfig.json` embeds build-dir-relative paths. First configuration downloads third-party dependencies and prints non-fatal coverage-tool warnings (missing lcov/genhtml/llvm-cov-gcov is fine).

### Freshness: deciding what to rebuild

```bash
ninja -C $B -n <targets> | grep -E 'Compiling|Linking' && echo "REBUILD NEEDED"
```

- Only actual `Compiling`/`Linking` steps count as staleness. `Re-checking globbed directories` lines are routine and never a signal.
- If the dry-run schedules a CMake re-run (`Re-running CMake...`), the printed plan is truncated at that step: the absence of compile steps after it is NOT evidence of freshness — run the real ninja command and let CMake regenerate. Verified case: a stale `importPathManager.cpp.o` (object older than source) produced a dry-run that stopped at the CMake step, while the real build then ran 1995 steps.
- Cross-check with git: clean tracked sources in the consumed checkouts (`runtime_core/static_core`, ets_frontend areas feeding the build) mean no source drift since the last build.
