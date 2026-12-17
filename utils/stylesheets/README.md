# Stylesheet inventory and transformation

`observeStylesheets(document, report, excludedId)` reports document-order snapshots of ordinary style and stylesheet link owners. Call the returned cleanup function on invalidation. The content script enables diagnostics only in development. `pending` means there is no sheet object yet; `failed` requires an observed link error. Neither readability nor a nonempty rule list guarantees that a sheet applies.

`traverseStylesheet(sheet, visit)` visits a rule before its children, including imports and nested style rules. A blocked import does not hide its siblings. The inventory reuses per-sheet summaries until an observed change invalidates them. Direct CSSOM edits, adopted sheets and shadow roots are not tracked.

## Property roles

`classifyProperty(name)` accepts the canonical name returned by `CSSStyleDeclaration.item(i)`. It does not parse raw CSS or inspect a value.

| CSSOM longhand | Role |
| --- | --- |
| `color` | `foreground` |
| `background-color` | `background` |
| `border-{top,right,bottom,left}-color` | `border` |
| `border-{block,inline}-{start,end}-color` | `border` |
| Other names, including shorthands and custom properties | `null` (leave alone) |

Each `CSSStyleRule` contributes its enumerated property names to `rules.declarations`. `total` includes all names, including non-color properties. `custom` counts `--*` separately; it is not a color role. The browser may expand one shorthand into several longhands. Counts describe accessible style rules, not authored declarations, active styles, elements or transformable literals. The inventory never reads property values.

A role is only a candidate. Before any future override, check the actual longhand value. An empty string can indicate a pending substitution from a shorthand such as `background: var(--surface)`. Do not interpret that as transparent. Preserve unresolved values, `currentColor`, CSS-wide keywords and unsupported syntax. A parsed zero-alpha color can also be a shorthand reset rather than a visible surface. Leave outlines, SVG, decorations, shadows and controls to context-specific policies.

## Variable references (read-only)

`classifyVariable(property, value)` inspects one canonical CSSOM property and its serialized value. It uses `css-tree/tokenizer` for token boundaries, not a full declaration parser. `null` means no usable evidence, including empty longhands, escaped spellings and unrecognized or malformed references. It is not a CSS validity check. An explicit shorthand value must be supplied separately; the classifier cannot recover a hidden shorthand from an empty longhand.

- `kind: 'longhand'` gives the **property's** `role` from `classifyProperty`. Only `form: 'single'` identifies a direct whole-value reference without a fallback. This is still not proof that substitution yields a valid color.
- `kind: 'shorthand'` identifies a `background` or `border` family, not the role of each argument. In `border: var(--width) solid red` the reference is not a color.
- `kind: 'dependency'` describes a custom property referring to another name. `kind: 'unsupported'` records a use outside supported families, such as a shadow. Neither supplies a color role.

`form: 'fallback'` means the entire value is one `var()` with a comma, including an empty fallback. `form: 'compound'` covers everything else with references, including channels, gradients and lists. `names` preserves case, order, repeats and references in fallback branches. It does not say which branch won. The caller retains the original expression and scope. Classification does not inspect elements, resolve variables, change a plan or authorize a rewrite.

## Opt-in document lifecycle

`observeThemeScope(document, theme, excludedNames, report)` in `lifecycle.ts` owns one dynamic theme for the ordinary document scope. It is **not** enabled by the content script. Use one controller per clean document, without an overlapping static theme, other writers or site-specific policies. Pass known unmodeled custom property names; the controller includes readable `@property` registrations. The theme is snapshotted at startup; supplied exclusions are read at each pass. Changing the set alone does not schedule an update.

```ts
const stop = observeThemeScope(document, theme, excludedNames, status => {
  // Observe results, not a request to start a second controller.
});
const result = stop(); // disconnect before retiring ownership
```

The inventory batches ordinary owner changes and resource events. Each callback synchronously retires the previous variable and literal logs, traverses current readable sheets and imports, and plans from originals. The actual `sheet.disabled` flag controls participation. No asynchronous plan is kept across load events. The controller does not deduce independence from unchanged rule counts or an apparently literal-only insertion.

- `active`: the pass completed, possibly with no eligible writes. This is not certification of full page coverage.
- `waiting` / `incomplete`: pending resources / failed or inaccessible coverage or known document adoption. Do not install a partial theme; await a subsequent inventory report.
- `collision`: the reserved namespace is occupied. Neither plan is applied.
- `failed`: a rejected or stale activation was unwound. No automatic retry loop.
- `cleanup-pending`: retain the controller; no new activation until cleanup succeeds. The next inventory callback or a call to `stop()` retries cleanup.
- `conflict`: a page edit or ambiguous ownership blocked reuse. Observation ends after outstanding cleanup. Do not restart on the same contaminated scope.

`stop()` returns `stopped`, `cleanup-pending` or `conflict`. Call it again if cleanup is pending. A conflict remains sticky across retries. Stopping before the first frame cancels activation. Writes are synchronous, not atomic; a clean rebuild may expose the original page while a resource is pending.

No direct CSSOM mutation detection, inline discovery, constructed sheet observation, Shadow DOM traversal, dependency index or polling. A silent edit can remain stale until a relevant observed event. This baseline is for isolated lifecycle validation, not automatic activation on arbitrary sites.

## Shared scope planning

When both plans are needed, call `planScope(styles, theme, excludedNames)` from `variable-plan.ts` once per readable scope. It returns `{ literals, variables }`. `literals` is an insertion-ordered `Map` from each changed declaration block to its `DeclarationChange[]`. `variables` has the same contract as `planVariables`. The scan deduplicates blocks by identity, shares enumerated longhand values, and uses one bounded literal batch cache. A namespace collision cancels variable changes, not literal discovery. Both outputs retain source blocks; discard them when the scope changes. Use the standalone APIs when only one plan is needed.

For CSSOM blocks, the collector probes shorthand getters only when it sees the corresponding property family, including empty pending longhands. It checks for `cssText` availability without reading it. Minimal read-only adapters without that member still get all three shorthand probes. Every enumerated value is checked for reserved names until a collision is found, even on unsupported properties. Definition priorities are read during dependency resolution rather than for every unused token. Mixed-border safety checks can still rescan property names.

## Read-only variable plans

`planVariables(styles, theme, excludedNames)` takes all known declaration blocks in **one** readable cascade scope, not a separate batch for each sheet. Pass registered custom property names and names with known unmodeled definitions (e.g. inline overrides) in `excludedNames`. The caller owns discovery, coverage checks and invalidation. An empty set is not proof that a document has no registrations, scripts or hidden overrides.

The result contains `definitions` (new role-prefixed custom properties), `consumers` (redirects at the original property) and `collision`. Each entry retains its source block identity, property, CSSOM value and priority, plus the role, target name and proposed replacement. Emit one variant per demanded role at **every** known definition site, including unchanged overrides when another site changes. Keep aliases at their defining sites. A redirect such as `var(--nocturne-background--paper,var(--paper))` preserves the original reference if the derived name is unavailable; it cannot repair a stale inherited variant.

- Supports whole `var()` references and narrow nested name-only fallback chains on classified longhands, complete `background` and `border-color` shorthands, and `Npx solid var(...)` borders. The latter require a complete CSSOM shorthand getter. Mixed logical/physical border blocks are skipped for border planning.
- A missing, excluded, cyclic or unsupported dependency rejects the affected consumer and its uncommitted variants. This includes literal fallbacks, compound color functions and arbitrary shorthand components. Traversal is bounded to 32 active names and 16 references per expression. A detected `--nocturne-` namespace collision vetoes the scope. These guards do not discover names outside supplied CSSOM values.
- No literal consumer replacement is inferred from a snapshot. No variables are written. These plans are **not** inputs to `createDeclarationWriter()`: generated-property ownership, stale checks, rollback and live updates require separate handling. Drop plans when their scope changes; they retain declaration blocks.

## Guarded variable writer

```ts
const writer = createVariableWriter();
const plan = planVariables(styles, theme, excludedNames);
const activation = writer.apply(plan);
// Keep this writer until cleanup, including after incomplete rollback.
const cleanup = writer.restore();
```

Use one writer per fresh scope and only an intact plan built from live `CSSStyleDeclaration` blocks. Read-only test sources work for planning, not writing. `apply` checks every planned source value, priority, generated target absence and border ordering before mutation, then rechecks each change. It creates definitions before redirecting consumers and records actual CSSOM values. It cannot detect new overrides or namespace references elsewhere; the caller must invalidate stale scopes.

`apply` returns `{ status, writes, rollback }`. `applied` means the batch succeeded, `empty` means nothing to do, `busy` means an activation or cleanup is outstanding, and `blocked` indicates a namespace collision or a prior ownership conflict. `stale` means the plan no longer applies. A rejected write or DOM exception reports `failed`. `writes` counts verified writes before any rollback. Inspect non-null `rollback` just like `restore()`; never assume a failed activation left the page untouched.

During read-only preflight, the writer groups generated targets by declaration block and scans each multi-property block once. Single-property blocks use a direct name check. Enumerating names catches empty-valued custom properties that a value lookup can miss. The temporary index holds only planned target names and is discarded before mutation. Live checks before each write and after each removal still enumerate the block: a same-length edit can invalidate a snapshot, so these checks can still be quadratic for many targets in one block.

`restore()` unwinds consumers before removing generated properties and returns `{ restored, conflicts, pending }`. A failed cleanup stops at that entry: retain the writer and retry while `pending` is nonzero. Page-edited or detached entries are released as conflicts, not overwritten. Any conflict blocks subsequent activation on this writer. In particular, a partial shorthand edit may leave a hidden reference even when the visible color reverts. Do not bypass the block by recreating a writer on the same affected scope; wait for a rebuild or reload. The log holds declaration references until released. These synchronous writes are observable by the page and are not an atomic browser transaction.

## Static declaration plans

`planDeclarations(rule.style, theme)` returns changed longhands in CSSOM enumeration order. It reads values only for known roles and priority only for changes. Each entry retains the CSSOM value, priority (`''` or `'important'`), role, parsed original and full-precision transformed RGBA. The caller supplies the theme and retains the rule, selector and surrounding conditions. The planner neither writes styles nor resolves the cascade.

Empty, unsupported, malformed, fully transparent and exact pass-through values produce no change. No backdrop is inferred, so there is no pair correction or quantization. A plan is **not** a standalone override sheet: e.g. appending a transformed `.x { color: #111 }` after a later `.x { color: var(--ink) }` could incorrectly defeat the later rule. Preserve cascade position and priorities when applying changes.

## Optional batch planning

Use `planDeclarations(style, theme)` for isolated blocks. For a synchronous pass over many blocks with repeated literal colors, create one `const plan = createBatchPlanner(theme)` before traversal, then call `plan(rule.style)` for each style rule. Discard the function when the batch ends. A new batch starts empty and snapshots its own theme.

Only the base transformation is cached. The first 256 distinct role + integer RGB keys are retained; later misses compute normally without eviction. Fractional RGB bypasses the cache. The base curve does not depend on alpha, so each result uses the current input's exact opacity. Plans do not share mutable color objects. Parsing, priority reads, cascade decisions, contrast correction and browser objects are not cached. For variable-heavy or mostly unique input, the extra lookup and storage may not pay off.

## Guarded in-place writer

```ts
const writer = createDeclarationWriter();
const applied = writer.apply(rule.style, planDeclarations(rule.style, theme));
// On disable or invalidation (register cleanup before applying):
const cleanup = writer.restore();
```

Use one writer per activation across ordinary readable style rules. Pass only plans for the same block. The writer temporarily changes page-visible CSSOM, not the source text or rule list. It sends fractional RGBA and the original priority to `setProperty`, then records the browser's actual serialization. `apply` counts applied, skipped (already owned, unsafe border or no observable change), stale (detached or changed value/priority) and failed operations. Restore before replanning for a different palette.

`restore` checks declaration identity, value and priority, never a rule index or whole `cssText`. It releases restored and conflicting records. A DOMException or unsuccessful restoration is counted as failed; retain the writer to retry failed cleanup. These edits are per-property, not atomic. Drop the writer when its session ends: it holds strong references for undo. No automatic content-script activation is installed.

Firefox can reorder physical and logical borders when setting a longhand. Skip border changes in mixed blocks, even if the current writing direction would make them safe. If the page introduces that ambiguity during activation, cleanup reports a conflict instead of reordering the page's border; a transformed value can remain. A page write identical to our stored value and priority is indistinguishable from an untouched declaration. Detached rules and page-owned changes are not overwritten.
