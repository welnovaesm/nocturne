import {
  isInSrgbGamut,
  linearToOklab,
  linearToSrgb,
  oklabToLinear,
  oklchToOklab,
  srgbToLinear,
} from './convert.ts';
import type { Oklab, Oklch, Srgb } from './types';

// CSS Color 4 local MINDE: just-noticeable difference in OKLab and search tolerance.
const JND = 0.02;
const EPSILON = 0.0001;

function clip(color: Srgb): Srgb {
  return {
    space: 'srgb',
    r: Math.min(1, Math.max(0, color.r)),
    g: Math.min(1, Math.max(0, color.g)),
    b: Math.min(1, Math.max(0, color.b)),
    alpha: color.alpha,
  };
}

function clippingError(candidate: Oklab, clipped: Srgb): number {
  const actual = linearToOklab(srgbToLinear(clipped));
  return Math.hypot(candidate.l - actual.l, candidate.a - actual.a, candidate.b - actual.b);
}

/**
 * Map an OKLCH target to bounded, unrounded sRGB, preserving alpha.
 * Search at fixed lightness and hue. Each candidate is compared to its own
 * clipped color, not to the original target (CSS Color 4, local MINDE).
 * https://www.w3.org/TR/css-color-4/#pseudo-binsearch
 */
export function mapToSrgbGamut(target: Readonly<Oklch>): Srgb {
  if (target.l >= 1) return { space: 'srgb', r: 1, g: 1, b: 1, alpha: target.alpha };
  if (target.l <= 0) return { space: 'srgb', r: 0, g: 0, b: 0, alpha: target.alpha };

  const origin = oklchToOklab(target);
  const encoded = linearToSrgb(oklabToLinear(origin));
  if (isInSrgbGamut(encoded)) return encoded;

  let clipped = clip(encoded);
  if (clippingError(origin, clipped) < JND) return clipped;

  let low = 0;
  let high = target.c;
  let lowInGamut = true;
  while (high - low > EPSILON) {
    const c = low + (high - low) / 2;
    const candidate = oklchToOklab({ ...target, c });
    const rgb = linearToSrgb(oklabToLinear(candidate));
    if (lowInGamut && isInSrgbGamut(rgb)) {
      low = c;
      continue;
    }

    clipped = clip(rgb);
    const error = clippingError(candidate, clipped);
    if (error < JND) {
      if (JND - error < EPSILON) return clipped;
      // The lower bound can now be outside sRGB but perceptually close to its clip.
      lowInGamut = false;
      low = c;
    } else {
      high = c;
    }
  }
  return clipped;
}
