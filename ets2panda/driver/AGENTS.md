# driver Module

> Maintenance: When using an agent to modify code, any new code structure or functional feature must be reflected in this AGENTS.md in the same change.

Before planning or editing, read `docs/knowledge/ets2panda/Driver_Knowledge_Base.md` (repository-relative) and follow the root verification/evidence rules.

**Name**: driver
**Purpose**: Orchestrates ArkTS/ETS compilation pipeline: build configuration, dependency analysis, compilation execution, and output linking. Bridges the compiler (ets2panda) with build systems (hvigor).
**Primary Language**: TypeScript (build_system, interop_toolkits) + C++ (dependency_analyzer)

## 1. Directory Structure

```
driver/
├── build_system/                    # TypeScript build orchestration
│   ├── src/
│   │   ├── entry.ts                 # Entry point, build orchestration
│   │   ├── types.ts                 # TypeScript type definitions
│   │   ├── pre_define.ts            # Constants and configuration
│   │   ├── dependency_analyzer.ts   # TypeScript wrapper for dependency analysis
│   │   ├── logger.ts                # Logging utility
│   │   ├── build/                   # Build modes and workers
│   │   │   ├── build_mode.ts        # Standard build mode
│   │   │   ├── base_mode.ts         # Base build mode
│   │   │   ├── build_framework_mode.ts # Framework build mode
│   │   │   ├── generate_arktsconfig.ts # ArkTS config generation
│   │   │   ├── compile_process_worker.ts # Process-based compilation
│   │   │   ├── compile_thread_worker.ts  # Thread-based compilation
│   │   │   └── declgen_process_worker.ts # Declaration generation
│   │   ├── init/                   # Initialization
│   │   │   ├── process_build_config.ts  # Process build config JSON
│   │   │   └── init_koala_modules.ts   # Initialize Koala modules
│   │   ├── util/                   # Utilities
│   │   │   ├── ets2panda.ts         # ets2panda wrapper
│   │   │   ├── graph.ts              # Graph data structure
│   │   │   ├── TaskManager.ts        # Worker task management
│   │   │   ├── statsRecorder.ts       # Performance statistics
│   │   │   └── [other utilities]
│   │   └── plugins/                # Plugin system
│   │       ├── plugins_driver.ts     # Plugin driver
│   │       ├── KitImportTransformer.ts # @kit import transform
│   │       └── FileManager.ts        # File operations
│   ├── test/                       # Test suites
│   │   ├── ut/                      # Unit tests
│   │   ├── e2e/                     # End-to-end tests
│   │   └── plugin/                  # Plugin tests
│   ├── docs/                       # Documentation
│   ├── package.json
│   ├── tsconfig.json
│   └── eslint.config.mjs
├── interop_toolkits/                # Cross-language interop toolchain (TS packages, each with its own AGENTS.md)
│   ├── common/                      # Shared toolkit library (file indexing, arktsconfig, diagnostics, pipeline infra)
│   ├── declgen/                     # CLI workflows, separate declaration and cache abilities, worker and storage infrastructure
│   │   └── test/                    # src/ mirrors CLI and shared modules; legacy/ covers Hvigor
│   ├── dependency-resolver/         # Static + dynamic dependency resolution
│   ├── gluegen/                     # Glue code generation (TS wrapper + native side)
│   ├── ci-build/                    # GN-route packaging scripts
│   ├── workspace.gni                # GN workspace assembly
│   └── BUILD.gn
└── dependency_analyzer/              # C++ dependency analysis tool
    ├── dep_analyzer.h
    ├── dep_analyzer.cpp
    ├── main
    ├── CMakeLists.txt
    └── BUILD.gn
```

For any path under `interop_toolkits/`, route to the closest package `AGENTS.md` first — package-level commands, test gates, and traps differ from `build_system/` (for example, the declgen gate is `npm test` = ut + dynamic + static, not `ut_test`/`actual_test`; the gluegen gates are `npm test` plus the native `ninja gluegen_unit_tests` / `ninja gluegen_e2e_tests` targets). The shared C++ toolchain build recipe and freshness rules live in `docs/knowledge/Build_Environment.md` §5; module test guides link to it instead of duplicating.

## 2. Build Commands

### 2.1 Building

```bash
npm install
npm run build            # Compile TypeScript to dist/
npm run build_debug      # Build with source maps
```

## 3. Architecture

### 3.1 Build Pipeline

1. **Configuration Processing** - Parse and validate build config JSON
2. **Module Collection** - Build module dependency graph
3. **arktsconfig Generation** - Generate arktsconfig.json for each module
4. **Dependency Analysis** - Run C++ analyzer to build file dependency graph
5. **Compilation** - Execute compilation (parallel/simultaneous/sequential)
6. **Linking** - Merge ABC files into final output

The build driver passes `--extension ats` for compilation and declaration generation unless `isStrictMode` is true and `frameworkMode` is not true.

### 3.2 Key Components

- **Build Modes**: BaseMode (parallel/concurrent/simultaneous), BuildMode, BuildFrameworkMode
- **Dependency Analysis**: TypeScript wrapper + C++ analyzer tool
- **arktsconfig Generation**: Singleton generator with SDK dependency resolution
- **Plugin System**: PARSED, CHECKED, CLEAN hooks
- **Task Management**: Worker pool for parallel compilation

## 4. Dependencies

****Used by**: hvigor (build system)
**Uses**: ets2panda (C++ compiler), Koala bindings

## 5. Development Notes

### 5.1 Build Configuration

Build config is passed as JSON from hvigor. Key fields include:
- buildType, buildMode, es2pandaMode
- moduleType (HAP/FEATURE/SHARED/HAR)
- sourceRoots, compileFiles
- dependencyModuleList
- paths, plugins, SDK paths

### 5.2 Incremental Builds

File hash caching (hash_cache.json) enables incremental compilation. Unchanged files are filtered from the dependency graph.
Dynamic interop builds also watch declaration paths after deletion: a missing declaration invalidates its static importers so the static compiler reports the missing dependency. Dependency analysis retains the logical dynamic node without reading the dynamic source.

### 5.3 Graph Clustering

Optional clustering merges files into batches when file count exceeds CLUSTER_FILES_THRESHOLD (460) for improved parallelism.

### 5.4 Worker Communication

Workers communicate via message passing. Message types include DECL_GENERATED, ABC_COMPILED, ERROR_OCCURED, ASSIGN_TASK.

### 5.5 Plugin Development

Plugins can hook into PARSED (after parsing), CHECKED (after type checking), and CLEAN (after compilation) stages. Use PluginDriver to register and execute plugins.

### 5.6 Gluegen Static Source Extensions

Gluegen treats `.ats` as the canonical static ArkTS suffix. Legacy `.ets` sources remain supported when their first trimmed line is exactly `'use static'`. Native simultaneous parsing uses `--extension ats`, and single-file JSON emission strips both `.ats` and `.d.ats` in addition to the legacy source suffixes.

### 5.7 Interop Configuration

Keep the synchronous `build_system` resolver and the asynchronous `interop_toolkits/common` resolver aligned on `interopEntries.static`, `dynamic`, `dependency.package` and `dependency.source`. Project-level `interopBuildOption` is separate from module entries.
