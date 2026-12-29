# Diagnostics

The unified diagnostic engine: one authority per run for every diagnostic
produced by declgen — dynamic stages, static workers, the runner. Producers
report; the boundary drains and decides rendering and the exit code.

The design document is `DIAGNOSTICS_DESIGN.md` (package root); the registry
(YAML + generator) is `diagnostics/` (package root).

## Layout

| File                  | Responsibility                                                                                                                                 |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `diagnostic.ts`       | The canonical model (`Diagnostic`, JSON-serializable; zero dependencies)                                                                       |
| `codeEntry.ts`        | The `CodeEntry`/`GraveyardEntry` shapes and the generic `def()` constructor                                                                    |
| `codes.generated.ts`  | The registry data, generated from `diagnostics/diagnostics.yaml` (DO NOT EDIT)                                                                 |
| `codes.ts`            | Registry runtime: lookup indexes, `parseSpec`, `classOf`, the category vocabulary                                                              |
| `engine.ts`           | Collect, deduplicate, stable-sort, checkpoint/rollback, one-shot consuming `drain()`                                                           |
| `policy.ts`           | Severity rules (`suppress/info/warning/error`), applied at drain time, last rule wins                                                          |
| `outcome.ts`          | `deriveOutcome()`: success / source-error / tool-error — a pure function of the diagnostic domain                                              |
| `fromError.ts`        | The error → diagnostic bridge for the runner path (and the project-model error tiers)                                                          |
| `emitters/emitter.ts` | The emitter contract: `emit(diagnostics)` consumes a drained batch, exactly once                                                               |
| `emitters/cli.ts`     | stderr rendering, message-first (`level [code]: message[. At file:line:col]`), embedded locations not repeated, self-contained colour handling |
| `emitters/hvigor.ts`  | LogData construction + the ID → hvigor code mapping (deployment knowledge lives here, not in the registry)                                     |

The public surface is `index.ts`: the engine, the policy, the outcome
derivation, the bridge and both emitters. Import from `.../diagnostics`
only. Importing the index does not load `@interop-toolkits/common` — the
error bridge and the hvigor sink are exposed through lazy getters.

## Producer usage

Registry-backed identity, filled with call-site data:

```ts
import { DiagnosticEngine } from '../diagnostics';

const engine = new DiagnosticEngine(policy);
const entry = TSC_DIAGNOSTIC; // a constant from codes.generated.ts
engine.report({
  code: entry.code,
  name: entry.name,
  severity: 'error',
  category: entry.category,
  producer: entry.producer,
  message: entry.message('Type ... is not assignable'),
  range: { fileName: 'a.ts', line: 3, column: 14 },
});
```

Dynamic stages use the `DiagnosticMessages` factory
(`src/engines/dynamic/stages/TransformationDiagnosticMessages.ts`) which produces
canonical partials from the same registry, and report through
`reportDiagnostic(ctx, partial, node)`; the static worker builds
`Diagnostic` payloads directly in `src/engines/static/declgen/worker.ts`.

## Boundary usage

The CLI drains its engine once at the process boundary. The legacy Hvigor
entry uses [legacy error dispatch](../../legacy/errors.ts) instead of the
`120` diagnostic sink. The [static adapter](../../legacy/adapter/staticDeclgenAdapter.ts)
reports each worker failure directly to the `114` logger, preserving order
and repeated failures.

```ts
// CLI mode: drain → createCliEmitter → deriveOutcome → ExitCode
const drained = engine.drain();
createCliEmitter().emit(drained);
const outcome = deriveOutcome(drained); // source-error → 1, tool-error → 3
```

`drain()` is one-shot and consuming: the batch is handed over and the engine
is spent. The dynamic pipeline exposes its engine as
`DeclgenResult.diagnostics` and the static side as
`StaticDeclgen.diagnostics`.

## Rules

- The engine never exits the process; exit decisions belong to the mode
  boundary.
- Structured diagnostics never travel through the `src/logger` facade — that
  is operational logging only.
- Policy resolution happens at drain/query time, so `hasErrors()` sees
  promoted warnings and native severities stay pristine for audit.
- Severity specs (name > code > category > domain keyword > `warnings`/`all`)
  resolve through `parseSpec`; unknown or retired specs are usage errors.
