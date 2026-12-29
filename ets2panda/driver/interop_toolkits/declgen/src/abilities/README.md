# Declgen abilities

An ability answers one domain question or performs one operation. A
[workflow](../workflows/) decides when to call it, whether to commit changes,
and how to handle failure. The public entries here are internal TypeScript
interfaces, not additions to the Hvigor API.

## What belongs in an ability?

Start by describing the operation without mentioning a command, a pipeline
stage or a particular caller. For example, "assign each shared source to one
target" is a declaration planning rule. "Run that rule after all targets
finish dependency analysis" is a workflow decision.

| If the code decides...                                                        | Put it in...                         | Example                                                                    |
| ----------------------------------------------------------------------------- | ------------------------------------ | -------------------------------------------------------------------------- |
| What a Declgen operation means and which rules it must preserve               | An ability                           | Decide which module owns a file or which cache directory Clean may remove. |
| When to run operations, how to combine them or whether to commit              | [Workflows](../workflows/)           | Commit Add edits before optional generation.                               |
| How to interpret command arguments or present results                         | [CLI](../entrypoints/cli/)           | Format a preview or select an exit code.                                   |
| Which concrete implementations to construct together                          | [Composition](../composition/)       | Supply a runner and session factory to Generate.                           |
| How to implement a generic technical mechanism                                | [Infrastructure](../infrastructure/) | Acquire an exclusive file lock or transport a worker request.              |
| How to convert language constructs or invalidate private engine caches        | [Engines](../engines/)               | Determine which dynamic sources need reprocessing.                         |
| How to represent data shared across layers without owning a business decision | [Shared](../shared/)                 | Carry a generation request or worker message.                              |

**Extend an existing ability** when the change follows the same rules and
uses the same domain model. For example, a new product/target binding rule
belongs in Project, not a new ability for each command that uses it.

**Create a separate ability** when the operation has a distinct purpose,
inputs, outcome and failure cases that can be tested without running a
workflow. It need not have two callers today. Cache management and artifact
management both use paths, but only one owns disposable state. Sharing a
filesystem API is not a reason to combine them.

**Keep a helper private** when it only supports one implementation. Do not
create an ability just to wrap a utility, rename a pipeline stage or expose
an engine's internal API.

## Public API contract

### One entry per ability

Use a `kebab-case` directory with `index.ts` and an English `README.md`.
Small abilities can implement their operations directly in `index.ts`.
For larger ones, explicitly re-export the supported operations, types and
errors. Keep adapters, selection helpers and storage implementations private.
Do not export an entire internal module just to make one function available.

For example, from a sibling ability:

```ts
import * as projectAbility from '../project';

const module = projectAbility.resolveModuleName(name, model);
type Metadata = projectAbility.ProjectMetadata;
```

Consumers of an ability's public entry use a lower-camel-case namespace
import. This keeps runtime and type-only imports consistent and makes the
owning ability explicit at each call site:

```ts
import * as compilerConfig from '../compiler-config';
import type * as projectAbility from '../project';

const configs = await compilerConfig.buildTargetCompilerConfigs(input, layout);
function useProject(model: projectAbility.ProjectMetadata): void {}
```

Do not import `../project/projectSelection` or `../project/model/projectMetadata`,
even for types. Consumers should survive a reorganization of Project's
internal files. Imports inside the same ability may use private paths.

### Inputs, outputs and dependencies

- **Accept only what the operation needs.** Prefer explicit arguments or a
  named request with `readonly` fields. Do not pass CLI context, pipeline
  scope or a complete session just to reach one value. For example,
  [CompilerConfigInput](compiler-config/index.ts) selects only project
  metadata, SDK and entry modules from the generation request.
- **Make the result meaningful without the caller.** Return typed domain
  data, not console text, exit codes or pipeline artifacts. Distinguish
  expected output from observed output. A planned path is not a confirmed
  write, and `unknown` is not proof of reuse.
- **Expose narrow collaborators when needed.** For example, [interop config](interop-config/index.ts)
  accepts an `InteropConfigStore` so callers can supply storage without
  exposing the Node implementation. Keep worker and session lifetimes with
  their owner. Do not create a global pool or introduce a base class just
  to give all abilities the same shape.
- **Keep dependencies one-way.** Never import workflows, entrypoints or
  composition from an ability. If two abilities would call each other,
  first consider passing the result of one to the other in a workflow.

### Effects and failures

Name and document reads, writes, worker use, required locks and partial
failure behavior. Separate calculation from persistence when a caller needs
to inspect a result before writing it. For example, with a compiler input
and a target layout, the caller can stop after the first call:

```ts
import * as compilerConfig from '../compiler-config';

const configs = await compilerConfig.buildTargetCompilerConfigs(input, targetLayout);
// The workflow chooses whether downstream tools need files on disk.
await compilerConfig.writeTargetCompilerConfigs(configs);
```

Building reads SDK defaults but does not write files. Writing may leave the
first configuration on disk if the second write fails. Propagate failures
with enough context to identify the affected input or target. Do not return
an empty result for a failed operation. Leave presentation and exit codes to
the caller.

### What lint checks

[ESLint](../../eslint.config.mjs) checks import paths, re-exports and literal
dynamic imports. It rejects reverse dependencies from abilities and explicit
deep paths such as `../../abilities/project/projectSelection` in abilities
and workflows. Workflows must also avoid direct filesystem and engine imports;
workflows and entrypoints must use Cache Management instead of importing
cache infrastructure directly.

These checks match path text, not the resolved module graph. A sibling path
such as `../project/projectSelection` can bypass the deep-path pattern.
Reviewers must still check public entry use, dependency cycles and side effects.

## Which ability should I use?

| Ability                                                    | Operation                                                       | File system and worker effects                                                           |
| ---------------------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| [Project](project/README.md)                               | Discover modules and sources; select a product, targets and SDK | Discovery and SDK selection read files. Selection against the model is in memory.        |
| [Interop config](interop-config/README.md)                 | Prepare edits for `add`                                         | Reads files. Only `commit()` writes configuration.                                       |
| [Entry resolution](entry-resolution/README.md)             | Find configured roots and group sources by target               | Reads configuration; grouping uses the existing model.                                   |
| [Compiler config](compiler-config/README.md)               | Build or persist target compiler settings                       | Building reads SDK defaults. Persistence writes two cache files.                         |
| [Dependency analysis](dependency-analysis/README.md)       | Resolve imports for each target                                 | Nonempty analysis uses workers and may update analyzer caches.                           |
| [Declaration planning](declaration-planning/README.md)     | Assign shared sources and map expected outputs                  | In memory with an existing index and closures.                                           |
| [Declaration generation](declaration-generation/README.md) | Run the engines for one target                                  | Reads inputs and may write declarations and engine caches. The caller schedules workers. |
| [Artifact management](artifact-management/README.md)       | Locate and write declarations                                   | Path calculation is in memory. Writing creates directories and replaces content.         |
| [Cache management](cache-management/README.md)             | Locate, protect, snapshot or remove generated state             | Layouts are in memory. Locking, snapshot publication and cleanup modify `build/`.        |

## How workflows compose abilities

- **Generate** selects a project and resolves configured or explicit inputs.
  The [runner](../workflows/generate/runner.ts) publishes the request under
  the project lock. It groups entries, prepares compiler files, resolves
  dependencies, assigns shared sources, then plans and schedules outputs.
  A request, an expected output and a confirmed write are different facts.
- **[Add](../workflows/add.ts)** prepares edits before committing them. Optional
  generation uses the explicit files after commit. Generation failure does
  not undo the edits.
- **[Clean](../workflows/clean.ts)** removes project cache state, not declarations.

## Direct dependencies

Arrows point from a consumer to another ability. Solid arrows denote runtime
imports; dotted arrows denote type-only imports. Workflow ordering is not an
import dependency. For example, planning accepts an index rather than
calling the analyzer.

```mermaid
flowchart LR
    I[Interop config] --> P[Project]
    E[Entry resolution] -.-> P
    C[Compiler config] -.-> P
    C -.-> K[Cache management]
    C --> A[Artifact management]
    K -.-> P
    D[Dependency analysis] -.-> E
    D -.-> C
    D -.-> P
    D -.-> K
    D --> A
    G[Declaration generation] -.-> L[Declaration planning]
    G -.-> P
    G -.-> K
    G --> A
```

## Review checklist

- [ ] The operation has a clear owner. Its README says what it does and
      which responsibilities belong elsewhere.
- [ ] A caller can use the public entry without importing implementation
      files. Changed signatures and result semantics are reflected in callers.
- [ ] The README includes a realistic call, input assumptions, output
      guarantees, side effects, failure behavior and links to focused tests.
- [ ] Tests exercise the public contract, including failure paths and any
      promised absence of writes. Check the nearest workflow when behavior changes.
- [ ] New, moved or removed TypeScript files are reflected in [BUILD.gn](../../BUILD.gn).
      Follow the [package test guide](../../AGENTS.md).
- [ ] The ability table and dependency diagram above reflect the change.
