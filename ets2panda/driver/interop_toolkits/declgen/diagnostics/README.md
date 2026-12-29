# Diagnostics registry

This directory owns declgen's diagnostic identity system: the YAML registry
that defines every diagnostic the tool can emit, and the framework that
turns it into code.

## Layout

```
diagnostics/
├── diagnostics.yaml   # the single source of truth (15 entries today)
├── framework/         # build-time converter (pure JS, no compile step)
│   ├── model.js       #   YAML → in-memory registry shape (+ normalization)
│   ├── validator.js   #   lifecycle discipline enforcement
│   ├── generator.js   #   registry → codes.generated.ts
│   └── cli.js         #   generate / check commands
└── README.md
```

## diagnostics.yaml

One place defines everything known about a diagnostic: code, name, native
severity, category, producer, message template, params. Entry shape:

```yaml
- name: worker-task-timeout # identity + spec address (kebab-case, frozen)
  code: '12006001' # 8-digit: 120=DECLGEN + class digits + extension
  severity: error # native level (policy may override)
  category: worker # controlled vocabulary
  producer: static:worker
  message: '{description}' # named placeholders ↔ params, 1:1
  params: [description: string] # string | number only
  suggestion: '...' # optional
```

### Codes

8-digit pure numeric: `NNNCC EEE` — subsystem (120=DECLGEN) + class + extension.
The class digits are the **root cause category**:

| Class | Meaning                                                       | Exit code (CLI) |
| ----- | ------------------------------------------------------------- | --------------- |
| `00`  | undefined — root cause unclear / tool defect                  | 3               |
| `01`  | dependency — SDK, library, plugin version mismatch or missing | 3               |
| `02`  | script — user-written scripts or plugin errors                | 3               |
| `03`  | configuration — config files, env vars with wrong data        | 3               |
| `04`  | resource — files, packages, resource files not found          | 3               |
| `05`  | syntax — ArkTS, C++ and other language syntax errors          | 1               |
| `06`  | limit — memory, timeout, size, unsupported format/API         | 3               |
| `07`  | permission — insufficient permission for operations           | 3               |
| `08`  | operation — result inconsistent, root cause unclear           | 3               |
| `1x`  | custom — system-specific error types (10+)                    | 3               |

The class is derived from digits 4-5 (`classOf`); there is no `class` field.
The DECLGEN code IS the hvigor 8-digit code (120 subsystem) — no mapping
table needed; the hvigor emitter passes it through directly.

### Lifecycle discipline

- **Add**: append at the tail of the domain's section, taking the
  next-in-sequence code. Never cherry-pick a number.
- **Remove**: move the identity (code + name) into the `graveyard` section;
  codes and names are never reused. Context (why/when/successor) goes in a
  comment next to the entry — the runtime only recognizes and refuses.
- **Rename/recode**: not allowed — always a new entry plus a graveyard entry.

The graveyard holds code + name only:

```yaml
graveyard:
  - code: '12000001' # merged into 12000009 (v1.2)
    name: old-thing
```

The validator enforces all of this mechanically (see below).

## framework/

A pure-JS build-time tool. It is NOT a runtime dependency of declgen: `src/`
never imports it, and it does not ship in the package. Its only borrowed
dependency is js-yaml from the package's node_modules.

```
diagnostics/diagnostics.yaml
        │  node diagnostics/framework/cli.js generate
        ▼
src/diagnostics/codes.generated.ts   (committed; DO NOT EDIT header)
        │  node diagnostics/framework/cli.js check   (CI gate)
        ▼
"YAML edited but not regenerated" → non-zero exit
```

- `generate` — validate, regenerate, format through the package's prettier
  (so `generate` = `check` = `prettier --check` agree).
- `check` — regenerate in memory and diff; CI uses this to catch
  out-of-sync generated files.

The validator enforces: code format (`ID[012]NNNN`), per-domain
next-in-sequence appending, duplicate codes/names (graveyard included),
kebab-case names, severity vocabulary, and placeholder↔params consistency
(undeclared / unused / duplicate).

### Adding a diagnostic (workflow)

1. Append an entry to `diagnostics.yaml` in the right domain section,
   taking the next-in-sequence code.
2. `node diagnostics/framework/cli.js generate`.
3. Commit both the YAML and `src/diagnostics/codes.generated.ts`.
4. Consume the generated constant (e.g. `WORKER_TASK_TIMEOUT`) where the
   diagnostic is produced.

CI (`check`) fails if the generated file is stale.

## Related

- `src/diagnostics/` — the engine, severity policy, outcome derivation,
  error bridge and the two emitters (CLI + hvigor).
- `DIAGNOSTICS_DESIGN.md` (package root) — the full design document.
