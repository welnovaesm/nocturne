# Color engine contract

Import from `utils/color/index.ts`. The parser, conversions, `mapToSrgbGamut`,
`compositeOver`, `contrastRatio`, `createColorTheme`, `transformColor`, `correctContrast`,
`quantizeWithContrast`, the presets and engine types are available today.

## Two independent decisions

1. **Transform one color** using its CSS role and a resolved theme. This works even when
   only a stylesheet declaration is available. It cannot guarantee contrast.
2. **Check a pair** when the actual backdrop is known. Correct the top color if needed,
   leaving the backdrop fixed. The same transformed text may need different corrections
   over a card and over the page. Never cache these results by text color alone.

The caller resolves CSS properties, cascade, inheritance and layers. The engine takes
numbers, not selectors, CSS declarations or DOM nodes. It does not read browser state,
select a theme, mutate inputs, write styles, or maintain a global cache.

## Module boundaries and signatures

```ts
// gamut.ts — implemented. CSS Color 4 binary search with local MINDE.
function mapToSrgbGamut(target: Readonly<Oklch>): Srgb;

// contrast.ts — implemented. Resolve one layer at a time, bottom to top.
function compositeOver(top: Readonly<Rgba>, backdrop: OpaqueRgba): OpaqueRgba;
function contrastRatio(first: OpaqueRgba, second: OpaqueRgba): number;

// theme.ts — implemented. Validate and freeze a snapshot outside the per-color path.
function createColorTheme(parameters: ColorTheme): ColorTheme;

// transform.ts — implemented. No knowledge of the backdrop or a contrast threshold.
function transformColor(source: Readonly<Rgba>, role: ColorRole, theme: ColorTheme): Rgba;

// correction.ts — implemented. Input is already transformed; do not apply the curve twice.
function correctContrast(top: Readonly<Rgba>, backdrop: OpaqueRgba, minimum: number): ContrastResult;

// quantization.ts — use instead of correctContrast when the output needs integer RGB.
function quantizeWithContrast(top: Readonly<Rgba>, backdrop: OpaqueRgba, minimum: number): ContrastResult;
```

`types.ts` owns the color representations. `engine.types.ts` owns the policy types.
Use direct imports between modules; `index.ts` is the public entry point, not an internal
dependency. Do not import the extension's `utils/theme.ts` or the research lab here.

### Representation and failure rules

- `parseColor` accepts hex, supported `rgb()`/`rgba()` forms, the 148 CSS named
  colors (ASCII case-insensitive) and `transparent` (transparent black). It does
  not resolve `currentColor`, system colors or variables. For either `invalid` or
  `unsupported`, leave the declaration alone; do not substitute black or transparent.
- `Rgba` stores fractional encoded sRGB channels in [0, 255] and `a` in [0, 1].
  `Srgb` uses [0, 1] and `alpha`. Conversion may produce out-of-gamut values;
  `oklchToSrgb` must remain lossless with respect to range, not silently clip.
- Gamut mapping accepts OKLCH with finite lightness, nonnegative finite chroma,
  hue in [0, 360) or `NaN` for powerless hue, and valid alpha. Handle lightness
  at or beyond the endpoints as black/white. Preserve in-gamut colors to conversion
  precision. For out-of-gamut targets, accept clipping if its OKLab error is below
  0.02; otherwise search lower chroma at fixed lightness and hue using the
  [CSS Color 4 local MINDE algorithm](https://www.w3.org/TR/css-color-4/#pseudo-binsearch).
  Return finite channels in [0, 1] and the exact input alpha.
- Validate theme parameters at creation: `0 <= background.l <= bgCap < fgFloor <=
  foreground.l <= 1`, valid chroma and hue, positive finite `neutralChroma`. Reject
  invalid configuration with `RangeError`. Snapshot both poles so later changes to
  caller-owned objects cannot alter a resolved theme. No hard-coded palette in the math.
- Base transformation uses the source RGB, role and theme only. Preserve `a` exactly,
  including zero. Do not round intermediate channels. The CSS writer owns final
  serialization; check contrast again on serialized values in integration tests.
- Compose straight-alpha colors in encoded sRGB for the lab's ordinary CSS source-over
  model. Compute WCAG contrast from **linearized** relative luminances, without rounding
  the ratio. A minimum must be finite and in [1, 21]; reject invalid targets with
  `RangeError`. Low-level math assumes well-formed color inputs, like `convert.ts`.
- `correctContrast` leaves a passing input unchanged. If neither black nor white passes
  at the input alpha, return the original top color and its actual ratio with `met: false`.
  These endpoints bound the visible luminance for ordinary source-over on a fixed opaque
  backdrop. The caller decides whether to keep the pair, revise the background, or skip
  the override. The function never changes opacity or the backdrop.

### Theme presets

| Export | Background | Foreground |
| --- | --- | --- |
| `GRAPHITE_THEME` | `#181818` | `#e6e6e6` |
| `COOL_REFERENCE_THEME` | `#16181d` | `#e6e8eb` |

Both use `bgCap: 0.48`, `fgFloor: 0.62` and `neutralChroma: 0.02` for comparison.
These are trial parameters, not a contrast guarantee. Cool Reference has not yet had
its own calibration sweep. Neither preset changes the extension's static stylesheet.

```ts
const alternative = createColorTheme({ ...GRAPHITE_THEME, bgCap: 0.56 });
```

The returned theme and both OKLCH endpoints are frozen copies. Endpoint opacity is
ignored; the source color owns alpha. Neutral endpoints can have `NaN` hue, so these
objects are runtime values, not JSON settings. Store a preset name or source colors instead.

### Transform a single declaration

```ts
const parsed = parseColor('#f8f9fa');
if (parsed.ok) {
  const surface = transformColor(parsed.color, 'background', COOL_REFERENCE_THEME);
  // Fractional Rgba; approximately #181a1f when rounded to 8 bits.
}
```

- Backgrounds at or below `bgCap` and foregrounds at or above `fgFloor` pass through
  unchanged. Outside these ranges, linearly map OKLab lightness from the threshold
  toward the corresponding pole (white → background, black → foreground).
- Borders use a descending ramp between the OKLab lightnesses of 50% and 20%
  encoded sRGB grey. Use the original declaration, never the previous output.
- For near-neutrals, blend the OKLab `a`/`b` axes toward the theme tint. Unlike the
  lab prototype, the blend fades to zero at the lightness pass-through boundary.
  Border tint transitions from the foreground pole to the background pole.
  Colors at or above `neutralChroma` retain their chroma and hue before gamut mapping.
- The base curve cannot tell muted grey text on white from light text on a dark surface.
  It can reverse emphasis. Retain original colors for any later hierarchy-aware policy;
  correcting a single pair to a minimum ratio alone cannot reconstruct that ordering.

### Example: measure translucent text on a known background

```ts
const page: OpaqueRgba = { r: 32, g: 32, b: 32, a: 1 };
const text = { r: 255, g: 255, b: 255, a: 0.38 };
const visible = compositeOver(text, page);
const ratio = contrastRatio(visible, page); // ≈ 3.52:1, below 4.5:1
```

Compare the unrounded ratio against the threshold. Round only for display.

### Correct a pair

For each passing endpoint, bisect OKLCH lightness 16 times between the failing input
and that endpoint. Keep the input hue and chroma as targets, gamut-map every trial,
then measure its actual composite. Always keep a known passing candidate rather than
returning an unchecked midpoint. If both directions pass, prefer the smaller OKLab
distance from the original **visible** color (darker on an exact tie). This compares
two candidates, not a global optimum over all possible colors.

`result.color` is the uncomposited top color, not the visible composite. Recheck any
rounded CSS output. For example, correcting `#e0e0e0` on white to 4.5:1 yields grey
channels near 118.656; rounding them to 119 drops contrast below 4.5:1.

### Integer RGB output

`quantizeWithContrast(top, backdrop, minimum)` runs correction once and remeasures
nearest-integer RGB. If rounding loses a pass, choose the passing floor/ceil neighbor
closest to the fractional composite in OKLab (at most eight candidates). Keep exact
greys neutral. The white-card example becomes `#767676` at about 4.542:1. If the
minimum is unreachable, return the rounded input with `met: false`. The reported
ratio always describes the returned color at the original alpha.

Use the final backdrop, including any rounding of lower layers. This is not a CSS
formatter: changing alpha, e.g. by encoding it as an 8-bit hex channel, or changing
the backdrop requires a new check.

### Example: text over a translucent card

```ts
// page is the known opaque page color after theming. card and text are parsed Rgba.
const surface = compositeOver(transformColor(card, 'background', theme), page);
const label = transformColor(text, 'foreground', theme);
const result = correctContrast(label, surface, 4.5);
if (!result.met) {
  // Reconsider the pair before committing the override. Never silently raise alpha.
}
```

If the backdrop is unknown, skip the pair check. Do not assume the theme's background
pole is the visible surface. A gradient, image, or overlay covering both text and background
cannot generally be represented by one pair. Text emphasis across siblings and hover vs
resting state also require separate comparisons. No single-color API promises those checks.

## Acceptance cases

| Step | Regression or invariant |
| --- | --- |
| 4.2 | In-gamut round trips, saturated targets, powerless hue, black/white endpoints, exact alpha and bounded output. |
| 4.3 | Black/white = 21:1, identical colors = 1:1, transparent top returns backdrop, opaque top replaces it. |
| 4.4 | Reject inverted poles and non-finite thresholds. Compare Graphite and Cool Reference without embedding either in conversion code. |
| 4.5 | Deterministic, no mutation, alpha-independent RGB, role-specific targets. Keep yellow warning identity under visual review. |
| 4.6 | A 4.49 ratio misses 4.5. Even white at 38% opacity over `#202020` misses 4.5. Return an honest failure without changing opacity. |
| 4.7 | Recheck the benchmark's `#e0e0e0` text on white cards (about 1.32:1), not just on the dark page. Check gradients and interaction states separately. |
| 4.8 | Measure before caching. A bounded base cache must distinguish roles and themes; pair correction also depends on alpha, backdrop and target. |
| 4.9 | Integer RGB preserves fractional contrast passes at fixed alpha and backdrop, including the white-card regression. |
