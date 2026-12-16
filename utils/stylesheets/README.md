# Read-only stylesheet inventory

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
