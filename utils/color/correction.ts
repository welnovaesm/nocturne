import { compositeOver, contrastRatio } from './contrast.ts';
import { linearToOklab, rgbaToSrgb, srgbToLinear, srgbToOklch, srgbToRgba } from './convert.ts';
import type { ContrastResult, OpaqueRgba } from './engine.types';
import { mapToSrgbGamut } from './gamut.ts';
import type { Oklch, Rgba } from './types';

// At most 1/65536 of the OKLCH lightness range remains after 16 bisections.
const SEARCH_STEPS = 16;

function measure(color: Rgba, backdrop: OpaqueRgba, minimum: number): ContrastResult {
  const ratio = contrastRatio(compositeOver(color, backdrop), backdrop);
  return { color, ratio, met: ratio >= minimum };
}

function search(
  origin: Oklch,
  endpoint: 0 | 1,
  backdrop: OpaqueRgba,
  minimum: number,
): ContrastResult | null {
  // At fixed alpha, black and white bound every composited channel and thus luminance.
  const channel = endpoint * 255;
  let best = measure({ r: channel, g: channel, b: channel, a: origin.alpha }, backdrop, minimum);
  if (!best.met) return null;

  // Always retain a measured pass. Gamut mapping can introduce small discontinuities,
  // so the final midpoint alone is not a reliable answer.
  let failing = origin.l;
  let passing: number = endpoint;
  for (let i = 0; i < SEARCH_STEPS; i++) {
    const l = (failing + passing) / 2;
    const color = srgbToRgba(mapToSrgbGamut({ ...origin, l }));
    const candidate = measure(color, backdrop, minimum);
    if (candidate.met) {
      passing = l;
      best = candidate;
    } else {
      failing = l;
    }
  }
  return best;
}

/**
 * Adjust a transformed color over a known opaque backdrop, without changing alpha.
 * Prefer the smaller visible OKLab change when both directions can meet the target.
 * If neither can, return the input color and its actual contrast with met: false.
 */
export function correctContrast(
  top: Readonly<Rgba>,
  backdrop: OpaqueRgba,
  minimum: number,
): ContrastResult {
  if (!Number.isFinite(minimum) || minimum < 1 || minimum > 21) {
    throw new RangeError('minimum contrast must be finite and in [1, 21]');
  }

  const original = measure({ ...top }, backdrop, minimum);
  if (original.met || top.a === 0) return original;

  const origin = srgbToOklch(rgbaToSrgb(top));
  const darker = search(origin, 0, backdrop, minimum);
  const lighter = search(origin, 1, backdrop, minimum);
  if (!darker) return lighter ?? original;
  if (!lighter) return darker;

  const visibleLab = (color: Readonly<Rgba>) =>
    linearToOklab(srgbToLinear(rgbaToSrgb(compositeOver(color, backdrop))));
  const start = visibleLab(top);
  const distance = (color: Rgba) => {
    const end = visibleLab(color);
    return Math.hypot(end.l - start.l, end.a - start.a, end.b - start.b);
  };
  return distance(darker.color) <= distance(lighter.color) ? darker : lighter;
}
