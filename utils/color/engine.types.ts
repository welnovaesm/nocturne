import type { Oklch, Rgba } from './types';

/** Assigned by the caller from the CSS property, not inferred from the color. */
export type ColorRole = 'background' | 'foreground' | 'border';

/** A palette endpoint has no opacity of its own. The source color supplies alpha. */
export type ThemePole = Readonly<Omit<Oklch, 'alpha'>>;

/** Resolved theme parameters, not user settings or serialized CSS. */
export interface ColorTheme {
  readonly background: ThemePole;
  readonly foreground: ThemePole;
  /** Positive OKLCH chroma threshold for blending near-neutrals toward the poles. */
  readonly neutralChroma: number;
  /** Maximum target background lightness, on the OKLCH 0–1 scale. */
  readonly bgCap: number;
  /** Minimum target foreground lightness, on the OKLCH 0–1 scale. */
  readonly fgFloor: number;
}

/** A resolved backdrop, including any underlying layers. */
export type OpaqueRgba = Readonly<Rgba> & { readonly a: 1 };

/** The ratio is measured after compositing the returned color over its backdrop. */
export interface ContrastResult {
  readonly color: Rgba;
  readonly ratio: number;
  /** False if the correction did not reach the requested ratio at the original alpha. */
  readonly met: boolean;
}
