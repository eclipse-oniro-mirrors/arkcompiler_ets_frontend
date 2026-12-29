# Declaration planning

[Ability guide](../README.md) · [Public API and data model](index.ts)

Determine which declarations **should exist** for a selection. A
`DeclarationPlan` is neither a generation request nor a record of writes.
Both operations below run in memory given existing closures and a source index.

```ts
const owned = deduplicateTargetClosures(closures);
const expected = createDeclarationPlan({ product, targets }, owned, index, 'partial');
```

## Assign ownership after analysis

The first target containing a file owns it. Process `default` first, then
other names in `localeCompare` order. Preserve file order within each
target and retain targets that lose all files. For example:

| Target    | Independent closure | Owned files   |
| --------- | ------------------- | ------------- |
| `default` | `a`, `shared`       | `a`, `shared` |
| `demo`    | `shared`, `b`       | `b`           |
| `preview` | `shared`            | none          |

## Map outputs and preserve scope

Planning visits the requested targets in selection order. For each normalized
module source it records `sourcePath`, `outputPath` and `language`. Dependencies
outside the static and dynamic source sets, such as SDK files, are skipped.
A missing target closure or a recognized source without an output mapping
raises an internal error.

The caller supplies scope. Config-root and explicit-file CLI requests are
`partial`; absence from such a plan does not prove an output is orphaned.
Use `complete` only when the caller can establish full coverage. Never
filter expected outputs by what an incremental run happens to rewrite.

When changing ownership or mapping, check [deduplication](../../../test/src/abilities/declaration-planning/deduplicateClosures.test.ts)
and [read-only planning](../../../test/src/workflows/generate/prepare.test.ts).
