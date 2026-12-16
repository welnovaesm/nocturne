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
