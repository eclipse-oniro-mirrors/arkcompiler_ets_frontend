# Interop config

[Ability guide](../README.md) · [Public API](index.ts)

Prepare edits to module `interop-config.json5` files. To **read** configured
generation roots instead, use [entry resolution](../entry-resolution/README.md).

## Preview before writing

```ts
const pending = await addInteropEntries({ files, projectDir: model.projectRoot }, cwd, model);
const preview = pending.updates;
if (confirmed) {
  await pending.commit();
}
```

The [application operation](application/addInteropEntries.ts) resolves files
against `cwd` and the [project model](../project/README.md). Without an
`entryModule`, it groups files by owning package. With one, it resolves the
requested module and validates dependency scope before editing that module.
`updates` identifies each destination, module and file count.

Use `interopEntries.static` and `interopEntries.dynamic` for local files and
`dependency.source[packageName].static` / `.dynamic` for dependency files.
Do not narrow an existing `dependency.package` selection. See the
[JSON5 example](../../entrypoints/cli/README.md#interop-configuration-format).

```mermaid
flowchart LR
    Files --> Validate --> Group --> Read --> Prepare
    Prepare --> Preview
    Preview -->|commit| Save[Write each document atomically]
```

## Failure and extension points

Preparation reads and validates **all** documents before returning. A rule
failure during preparation leaves every document untouched. Skipping
`commit()` is sufficient for a preview. A commit writes sequentially: if the
second write fails, the first may already be visible. Propagate the error;
there is no multi-file rollback.

Keep validation in [domain rules](domain/interopConfigRules.ts). Supply an
[InteropConfigStore](application/interopConfigStore.ts) as the fourth argument
to test read or commit failures without replacing the application logic.
Confirmation and optional generation belong to the Add workflow.

See the [rule and editor tests](../../../test/src/abilities/interop-config/).
