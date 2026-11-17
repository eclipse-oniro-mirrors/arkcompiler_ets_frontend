# project

This is a shared benchmark-case project for LSP API performance tests.

Design goals:
- Reuse one compact project across multiple benchmark APIs.
- Provide cross-file symbols for completion, definition, references, rename, and quick info.
- Keep dedicated files for diagnostics and formatting scenarios.
- Include both a small file and a large file for size-based performance testing.

Key files:
- `entry.ats`: main entry and anchor hub.
- `api_surface.ats`: export aggregation for cross-file navigation.
- `domain.ats`, `services.ats`, `registry.ats`, `helpers.ats`: shared symbol graph.
- `diagnostics_cases.ats`: syntactic/semantic boundary samples.
- `formatting_cases.ats` + `expected/formatting_expected.ats`: formatting scenarios.
- `shared_small_100.ats`, `shared_large_1000.ats`: size-scale workloads.
