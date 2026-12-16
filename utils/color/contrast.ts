import { rgbaToSrgb, srgbToLinear } from './convert.ts';
import type { OpaqueRgba } from './engine.types';
import type { Rgba } from './types';

/** Straight-alpha source-over in encoded sRGB. Resolve layers from bottom to top. */
export function compositeOver(top: Readonly<Rgba>, backdrop: OpaqueRgba): OpaqueRgba {
  const remaining = 1 - top.a;
  return {
    r: top.r * top.a + backdrop.r * remaining,
    g: top.g * top.a + backdrop.g * remaining,
    b: top.b * top.a + backdrop.b * remaining,
    a: 1,
  };
}

// WCAG 2.2 relative luminance uses linear light, unlike the compositing step above.
function relativeLuminance(color: OpaqueRgba): number {
  const { r, g, b } = srgbToLinear(rgbaToSrgb(color));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two resolved colors, without rounding for display. */
export function contrastRatio(first: OpaqueRgba, second: OpaqueRgba): number {
  const a = relativeLuminance(first);
  const b = relativeLuminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
