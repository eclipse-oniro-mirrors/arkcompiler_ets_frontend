# Benchmark Anchor Notes

## Shared Entry Anchors
- File: `entry.ats`
- Symbol: `targetAdminValue`
- Typical use: references/rename/quick-info anchor

## Definition Cross-File
- Call site: `entry.ats`, `createAdmin("Mika")`
- Definition target: `services.ats`, `createAdmin`

## Completion
- Common completion context can be placed after:
  - `localRegistry.`
  - `targetAdminValue.`
  - `CreateSymbolRegistry(`

## Formatting
- Input file: `formatting_cases.ats`
- Expected file: `expected/formatting_expected.ats`

## Size Benchmarks
- Small file: `shared_small_100.ats` (~100 lines)
- Large file: `shared_large_1000.ats` (~1000 lines)
