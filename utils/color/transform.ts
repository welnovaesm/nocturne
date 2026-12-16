import {
  linearToOklab,
  oklabToOklch,
  oklchToOklab,
  rgbaToSrgb,
  srgbToLinear,
  srgbToRgba,
} from './convert.ts';
import type { ColorRole, ColorTheme, ThemePole } from './engine.types';
import { mapToSrgbGamut } from './gamut.ts';
import type { Oklab, Rgba } from './types';

function greyLightness(value: number): number {
  return linearToOklab(srgbToLinear({ space: 'srgb', r: value, g: value, b: value, alpha: 1 })).l;
}

// The lab's border ramp runs from 50% to 20% encoded sRGB grey, not OKLab L.
const BORDER_LIGHT = greyLightness(0.5);
const BORDER_DARK = greyLightness(0.2);

function mix(from: number, to: number, amount: number): number {
  return from + (to - from) * amount;
}

function poleTint(pole: ThemePole): Oklab {
  return oklchToOklab({ ...pole, alpha: 1 });
}

/**
 * Transform a single declaration without guessing its backdrop. The cap and floor
 * constrain target lightness before gamut mapping, not the final contrast ratio.
 */
export function transformColor(source: Readonly<Rgba>, role: ColorRole, theme: ColorTheme): Rgba {
  const input = linearToOklab(srgbToLinear(rgbaToSrgb(source)));
  // Matrix round-off can put white just above 1. Keep interpolation inside its endpoints.
  const l = Math.min(1, input.l);
  const { bgCap, fgFloor } = theme;
  let lightness: number;
  let strength: number;

  switch (role) {
    case 'background':
      if (l <= bgCap) return { ...source };
      strength = (l - bgCap) / (1 - bgCap);
      lightness = mix(bgCap, theme.background.l, strength);
      break;
    case 'foreground':
      if (l >= fgFloor) return { ...source };
      strength = (fgFloor - l) / fgFloor;
      lightness = mix(fgFloor, theme.foreground.l, strength);
      break;
    case 'border':
      strength = 1;
      lightness = mix(BORDER_LIGHT, BORDER_DARK, l);
      break;
  }

  const target = { ...input, l: lightness };
  const chroma = Math.hypot(input.a, input.b);
  if (chroma < theme.neutralChroma) {
    // Mix Cartesian axes, not hue angles: neutrals have no meaningful hue. Fade
    // to zero at both the chroma threshold and the lightness pass-through edge.
    const weight = strength * (1 - chroma / theme.neutralChroma);
    const tint = poleTint(role === 'foreground' ? theme.foreground : theme.background);
    if (role === 'border') {
      const foreground = poleTint(theme.foreground);
      tint.a = mix(foreground.a, tint.a, l);
      tint.b = mix(foreground.b, tint.b, l);
    }
    target.a = mix(input.a, tint.a, weight);
    target.b = mix(input.b, tint.b, weight);
  }
  return srgbToRgba(mapToSrgbGamut(oklabToOklch(target)));
}
