# Artifact management

[Ability guide](../README.md) · [Public API and implementation](index.ts)

Manage declaration output, not rebuildable [cache state](../cache-management/README.md).

```ts
const root = declarationRoot(projectRoot, packageName);
writeDeclaration(artifact.outputPath, content);
```

- `declarationRoot` joins `<project>/interop-gen/<package>` without touching
  the filesystem. Compiler configuration, source indexing and static
  generation use this convention.
- `writeDeclaration` creates missing parent directories and synchronously
  writes UTF-8 content, replacing an existing file. It accepts a full path;
  it does not derive or validate that path against `root`. The dynamic
  adapter must supply the mapped output from the declaration plan.

The write is not an atomic cache update. Filesystem errors propagate to
the adapter, which must not report a successful write on failure.
Keep path changes consistent with [planning](../declaration-planning/README.md).
Check [output and write failures](../../../test/src/workflows/generate/prepare.test.ts)
and [declaration preservation during cleanup](../../../test/src/workflows/clean.test.ts).
