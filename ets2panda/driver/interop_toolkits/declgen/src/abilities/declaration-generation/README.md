# Declaration generation

[Ability guide](../README.md) · [Public API](index.ts)

Execute one target's [planned artifacts](../declaration-planning/README.md).
Pass the selected SDK **layout**, not the enclosing product selection.
The caller schedules targets and owns the worker session and project lock.

```ts
const result = await generateTargetDeclarations({
  projectMetadata,
  sdk: plan.sdk.layout,
  targetLayout,
  artifacts,
});
```

## Engine adapters

```mermaid
flowchart TD
    Input[Partition by language] --> S{Static inputs?}
    S -->|yes| Static[Await static adapter]
    S -->|no| D{Dynamic inputs?}
    Static -->|success| D
    Static -->|failure| Stop[Reject request]
    D -->|yes| Dynamic[Await dynamic adapter]
    D -->|no| R[Return target results]
    Dynamic -->|success| R
    Dynamic -->|failure| Stop
```

The [static adapter](staticAdapter.ts) builds the native configuration and
loads the engine on demand. Its `ArkUI-Interop` script is
`<static build-tools>/ui-plugins/lib/interop-plugins/index.js`. The
[dynamic adapter](dynamicAdapter.ts) loads SDK libraries and compiler options,
and passes the optional `<dynamic build-tools>/ets-loader/lib/process_interop_ui.js`
transformer to the dynamic plugin pipeline through [uiPlugin.ts](uiPlugin.ts).
SDK selection registers only plugin scripts that exist; the execution adapters
consume that selection without probing the filesystem again. Dynamic generation
enables output verification and writes through
[artifact management](../artifact-management/README.md). An unmapped
emission or write failure rejects the request. Earlier outputs are not rolled
back. Both engines may update private caches.

## Interpreting results

Results list static artifacts before dynamic ones. Empty input runs neither engine.

| Status    | Evidence                                                                                                             |
| --------- | -------------------------------------------------------------------------------------------------------------------- |
| `written` | The dynamic callback wrote the planned file. `hash` describes the emitted content.                                   |
| `reused`  | No write was recorded, the dynamic source was unaffected and the expected output is a file.                          |
| `unknown` | Neither outcome is established. Static results use this status because the engine does not report individual writes. |

An affected source may render identical content without a write. Do not
infer reuse from a missing callback or treat these results as a persistent
success record. Keep engine-specific translation in the adapters. Check
[execution order](../../../test/src/abilities/declaration-generation/generateTarget.test.ts)
and [incremental output behavior](../../../test/src/workflows/generate/prepare.test.ts).
