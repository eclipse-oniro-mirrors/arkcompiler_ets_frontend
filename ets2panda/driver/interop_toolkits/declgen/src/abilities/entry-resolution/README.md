# Entry resolution

[Ability guide](../README.md) · [Public API](index.ts)

Resolve the starting points for generation, not the complete import graph.
The two operations can be used independently.

```ts
const configured = await resolveConfiguredGenerationEntries(root, model);
const entries = resolveTargetEntries({ ...configured, targets }, model.sources);
```

## From configuration to files

[Configured entry resolution](configuredEntries.ts) uses a root module and
the [project dependency graph](../project/README.md). It visits the root
and its direct and transitive dependencies once per package. Unrelated
modules do not contribute configurations. It reads project build options
separately and passes the module table and language host to the common
interop resolver.

The result preserves `buildOption`, distinct file paths in `entryFiles` and
package names in `entryModules`. Configuration reads can fail; propagate
resolver errors rather than treating them as an empty selection.

## From files to targets

For explicit input, skip the first call and supply `entryFiles`, `entryModules`
and `targets` directly. [Target selection](targetEntries.ts) matches exact
paths and package names in the supplied source index, without filesystem I/O.
It groups matching sources into `staticFiles` and `dynamicFiles` according
to recorded language and target membership. Unmatched sources contribute
nothing. Empty targets remain in the map.

Deduplicate within each target, **not across targets**. The same source may
resolve different imports in different compiler contexts. Change reachability
and target filtering separately; see [configuration tests](../../../test/src/workflows/generate/generationPlan.test.ts)
and [target tests](../../../test/src/abilities/entry-resolution/resolveEntries.test.ts).
