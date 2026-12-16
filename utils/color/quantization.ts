import { compositeOver, contrastRatio } from './contrast.ts';
import { linearToOklab, rgbaToSrgb, srgbToLinear } from './convert.ts';
import { correctContrast } from './correction.ts';
import type { ContrastResult, OpaqueRgba } from './engine.types';
import type { Rgba } from './types';

function toLab(visible: OpaqueRgba) {
  return linearToOklab(srgbToLinear(rgbaToSrgb(visible)));
}

/** Correct once, then reduce RGB to 8 bits without losing a pass on this backdrop. */
export function quantizeWithContrast(
  top: Readonly<Rgba>,
  backdrop: OpaqueRgba,
  minimum: number,
): ContrastResult {
  const corrected = correctContrast(top, backdrop, minimum);
  const { r, g, b, a } = corrected.color;
  const grey = top.r === top.g && top.g === top.b;
  const rounded = { r: Math.round(r), g: Math.round(g), b: Math.round(b), a };
  const ratio = contrastRatio(compositeOver(rounded, backdrop), backdrop);
  const met = ratio >= minimum;
  const introducedTint = grey && (rounded.r !== rounded.g || rounded.g !== rounded.b);
  if (!corrected.met || (met && !introducedTint)) {
    return { color: rounded, ratio, met };
  }

  // All-floor and all-ceil bound the fractional composite's luminance. At least
  // one must pass. Compare only passing neighbors, in visible rather than source RGB.
  const start = toLab(compositeOver(corrected.color, backdrop));
  let best: ContrastResult | undefined;
  let bestDistance = Infinity;
  function consider(color: Rgba) {
    const visible = compositeOver(color, backdrop);
    const ratio = contrastRatio(visible, backdrop);
    if (ratio < minimum) return;
    const end = toLab(visible);
    const distance = Math.hypot(end.l - start.l, end.a - start.a, end.b - start.b);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = { color, ratio, met: true };
    }
  }

  if (grey) {
    // Tiny conversion errors can put neutral channels on opposite sides of a step.
    const low = Math.floor(Math.min(r, g, b));
    const high = Math.ceil(Math.max(r, g, b));
    consider({ r: low, g: low, b: low, a });
    consider({ r: high, g: high, b: high, a });
  } else {
    for (let red = Math.floor(r); red <= Math.ceil(r); red++) {
      for (let green = Math.floor(g); green <= Math.ceil(g); green++) {
        for (let blue = Math.floor(b); blue <= Math.ceil(b); blue++) {
          consider({ r: red, g: green, b: blue, a });
        }
      }
    }
  }
  if (!best) throw new Error('No passing RGB bound for a passing fractional color');
  return best;
}
