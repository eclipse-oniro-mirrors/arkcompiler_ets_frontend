# Cache management

[Ability guide](../README.md) · [Public API](index.ts)

Manage rebuildable project state. Declaration files belong to
[artifact management](../artifact-management/README.md); cache formats and
invalidation algorithms remain private to each engine.

## Locate state without writing

```ts
const cacheRoot = resolveCacheLocation(projectRoot);
const layout = createCacheLayout(cacheRoot, product);
const targetLayout = layout.target(target);
const dynamicCache = targetLayout.resolve('dynamicDeclgen', 'cache');
```

```text
<project>/build/
├── .declgen.lock
└── .declgen/<product>/
    ├── generation-plan.json
    └── <target>/
        ├── arktsconfig.json
        ├── tsconfig.json
        ├── depAnalyzer/
        ├── staticDeclgen/
        └── dynamicDeclgen/
```

[Layouts](cacheLayout.ts) reject empty, absolute, dot and multi-segment
product or target names. `resolve` rejects paths equal to or outside the
selected tool directory. These are path calculations, not existence checks.

## Lock and snapshot lifecycle

The [runner](../../workflows/generate/runner.ts) already owns this sequence.
Do not wrap it in a second `withCacheWriteLock` call.

```mermaid
sequenceDiagram
    participant R as Runner
    participant C as Cache management
    participant S as Session
    R->>C: Acquire project lock
    R->>C: Write request snapshot atomically
    R->>S: Create session and run pipeline
    R->>S: Close workers
    R->>C: Release lock
```

All products share declaration paths, so the lock is project-wide. Call
`writeGenerationSnapshot(plan, layout)` only while holding it. The
[snapshot](generationSnapshot.ts) describes inputs, **not successful
generation**. If publication fails, the runner releases the lock without
creating a session. Pipeline failure still requires worker shutdown.

## Cleanup and contention

[removeProjectCache](cacheCleanup.ts) takes the project root, not an arbitrary
deletion path. It uses the same lock when the build directory exists and
removes only `build/.declgen`. The sibling lock survives cache removal until
release. A competing writer fails rather than waiting. After abnormal
termination, check the recorded PID and project usage before removing a lock.

Keep storage mechanics in [infrastructure](../../infrastructure/cache/).
Check [layout](../../../test/src/abilities/cache-management/cacheLayout.test.ts),
[storage](../../../test/src/infrastructure/cache/nodeCacheStore.test.ts),
[cleanup](../../../test/src/workflows/clean.test.ts) and
[snapshot failures](../../../test/src/workflows/generate/prepare.test.ts).
