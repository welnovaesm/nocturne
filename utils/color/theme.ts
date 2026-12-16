import { ACHROMATIC_EPSILON, rgbaToSrgb, srgbToOklch } from './convert.ts';
import type { ColorTheme, ThemePole } from './engine.types';
import { parseColor } from './parse.ts';

function snapshotPole(pole: ThemePole, name: string): ThemePole {
  const { space, l, c, h } = pole;
  if (space !== 'oklch' || !Number.isFinite(l) || l < 0 || l > 1) {
    throw new RangeError(`${name} must be an OKLCH color with lightness in [0, 1]`);
  }
  if (!Number.isFinite(c) || c < 0) {
    throw new RangeError(`${name} chroma must be finite and nonnegative`);
  }
  const powerless = c <= ACHROMATIC_EPSILON && Number.isNaN(h);
  if (!powerless && !(Number.isFinite(h) && h >= 0 && h < 360)) {
    throw new RangeError(`${name} hue must be in [0, 360) or NaN for a powerless hue`);
  }
  // Copy only the pole coordinates: even a full Oklch input must not supply opacity.
  return Object.freeze({ space, l, c, h });
}

/** Validate once at theme creation, before transforming individual colors. */
export function createColorTheme(parameters: ColorTheme): ColorTheme {
  const { neutralChroma, bgCap, fgFloor } = parameters;
  const background = snapshotPole(parameters.background, 'background');
  const foreground = snapshotPole(parameters.foreground, 'foreground');
  if (!Number.isFinite(neutralChroma) || neutralChroma <= 0) {
    throw new RangeError('neutralChroma must be finite and positive');
  }
  if (
    !Number.isFinite(bgCap) ||
    !Number.isFinite(fgFloor) ||
    !(background.l <= bgCap && bgCap < fgFloor && fgFloor <= foreground.l)
  ) {
    throw new RangeError('Expected background.l <= bgCap < fgFloor <= foreground.l');
  }
  return Object.freeze({ background, foreground, neutralChroma, bgCap, fgFloor });
}

function presetPole(hex: string) {
  const parsed = parseColor(hex);
  if (!parsed.ok || parsed.color.a !== 1) throw new RangeError(`Invalid opaque theme pole: ${hex}`);
  return srgbToOklch(rgbaToSrgb(parsed.color));
}

// Shared trial settings isolate the palette difference; neither preset is a default.
const trialCurve = { neutralChroma: 0.02, bgCap: 0.48, fgFloor: 0.62 };

export const GRAPHITE_THEME = createColorTheme({
  ...trialCurve,
  background: presetPole('#181818'),
  foreground: presetPole('#e6e6e6'),
});

export const COOL_REFERENCE_THEME = createColorTheme({
  ...trialCurve,
  background: presetPole('#16181d'),
  foreground: presetPole('#e6e8eb'),
});
