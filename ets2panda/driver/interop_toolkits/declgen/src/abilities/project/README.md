# Project

[Ability guide](../README.md) · [Public API](index.ts)

Use this ability to discover the project once and share the same module,
dependency, target and source information across commands. It does not
resolve interop entries or generate compiler configurations.

## Discover and select

```ts
const model = await loadProjectMetadata(projectRoot);
validateProjectSelection({ product, target }, model);
const root = resolveModuleName(moduleName, model);
const targets = resolveTargetNames(target, model);
const sdk = await selectProjectSdk(model, product);
```

[Discovery](discovery/loadProjectMetadata.ts) reads manifests and source
metadata into [ProjectMetadata](model/projectMetadata.ts). Keep discovery
findings separate from invalid user selections. SDK selection is lazy:
callers that only need the model need not load an SDK.

## Selection rules

| Input                       | Behavior in [projectSelection.ts](projectSelection.ts)                                                                                                                                |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Module                      | A unique in-project name wins. Multiple matches are an error, even if a package matches. Only a missing name falls back to package lookup.                                            |
| Target                      | An explicit target is returned alone. Omission collects distinct non-test targets from project modules in encounter order. Expansion does not validate the name.                      |
| Product                     | If the profile omits products, only `default` is valid as an explicit product.                                                                                                        |
| Explicit product and target | At least one project module must allow the pair. A target without `applyToProducts` accepts all products. An omitted `default` binding is implicit; an omitted custom binding is not. |

Invalid selections raise `ConfigRuleError`. Do not silently substitute a
different module or target. Name lookup, validation and expansion use only
the supplied model.

## SDK layout and maintenance

[Product resolution](sdk/product.ts) determines the runtime OS and compile SDK
version. [SDK selection](sdk/select.ts) reads the installation and returns
separate static and dynamic roots. Prefer flattened `ets` and separate `ats`
components while supporting the older `ets/static` and `ets/dynamic` layout.
Keep installation-specific rules here rather than in generation adapters.

Cover selection changes in [projectSelection.test.ts](../../../test/src/abilities/project/projectSelection.test.ts)
and discovery or SDK changes in the [project tests](../../../test/src/abilities/project/).
