# Compiler config

[Ability guide](../README.md) · [Public API and builders](index.ts)

Build the ArkTS and TypeScript configurations for **one target**. The
caller supplies `projectMetadata`, `sdk` and `entryModules`, plus a
[target cache layout](../cache-management/README.md).

```ts
const configs = await buildTargetCompilerConfigs({ projectMetadata, sdk, entryModules }, targetLayout);
const paths = configs.paths;
// Only persist when downstream tools need files.
await writeTargetCompilerConfigs(configs);
```

## Calculation and persistence

| Operation                    | Contract                                                                                                             |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `loadTsCompilerOptions`      | Read the SDK defaults and apply Declgen overrides, including CommonJS, Node resolution, `ohpm` and `noEmit`.         |
| `buildTargetCompilerConfigs` | Return both configuration objects and their intended paths without creating directories or files.                    |
| `writeTargetCompilerConfigs` | Create the target directory and write `arktsconfig.json`, then `tsconfig.json`. Only the latter ends with a newline. |

The ArkTS builder uses the common configuration API and
[declaration roots](../artifact-management/README.md). TypeScript paths use
the project root as `baseUrl`, map package wildcards to selected source roots,
and retain unrelated SDK mappings. Keep target-specific rules here, not in
the [raw option reader](../../shared/readTsCompilerOptions.ts).

## Failure and testing

Calculated paths do not prove that files exist. Propagate SDK and write
errors before scheduling analysis. The two writes are not a transaction:
the first file may exist if the second fails. The workflow owns the lock.

When changing mappings, check both generated objects and persisted files
and verify calculation alone leaves the cache untouched in
[prepare.test.ts](../../../test/src/workflows/generate/prepare.test.ts).
