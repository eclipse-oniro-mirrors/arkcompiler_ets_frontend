# Dependency analysis

[Ability guide](../README.md) · [Public API and scheduling policy](index.ts)

Compute the source files reachable from each target's entries. Do not assign
shared files to a single target here: compiler paths can differ by target.

```ts
const closures = await resolveDependencyClosures({ projectMetadata, sdk }, tasks, workers);
const index = createSourceIndex(projectMetadata);
```

Each `TargetDependencyTask` pairs a target name and cache layout with
[language-specific entries](../entry-resolution/README.md) and persisted
[compiler config paths](../compiler-config/README.md). The caller provides
`workers.dependency()` and owns worker shutdown.

## Execution

```mermaid
flowchart LR
    T[Target] --> S[Nonempty static entries]
    T --> D[Nonempty dynamic entries]
    S --> W[Dependency executor]
    D --> W
    W --> M[Merge unique files per target]
    M --> R[Sorted closures]
```

With no inputs, the operation returns an empty list per target without
requesting an executor. Otherwise even serial analysis uses a worker.
`shouldParallelize` considers execution overrides, available workers, task
count and workload. Worker failures reject the call rather than returning
partial closures. Analysis may read sources and update analyzer caches.

## Two indexes, different purposes

Use [createSourceIndex](targetFileManager.ts) for planning: it registers
module sources and [declaration roots](../artifact-management/README.md).
The worker's target file manager also includes SDK mappings for import
resolution. Keep that distinction when adding new resolution contexts.

Change worker behavior in [dependencyWorkerTask.ts](dependencyWorkerTask.ts).
Check [closure tests](../../../test/src/abilities/dependency-analysis/dependencyClosure.test.ts)
and rebuild before running the [compiled worker test](../../../test/src/abilities/dependency-analysis/dependencyWorker.integration.test.ts).
