import { describe, expect, it } from 'vitest';
import {
  ACHROMATIC_EPSILON,
  COOL_REFERENCE_THEME,
  GRAPHITE_THEME,
  createColorTheme,
  oklchToSrgb,
  srgbToRgba,
  type ColorTheme,
} from './index';

const parameters: ColorTheme = {
  background: { space: 'oklch', l: 0.2, c: 0, h: NaN },
  foreground: { space: 'oklch', l: 0.9, c: 0.04, h: 260 },
  neutralChroma: 0.02,
  bgCap: 0.48,
  fgFloor: 0.62,
};

describe('createColorTheme', () => {
  it('freezes independent snapshots without changing or retaining caller-owned objects', () => {
    const background = { ...parameters.background, alpha: 0.4 };
    const foreground = { ...parameters.foreground, alpha: 1 };
    const input = { ...parameters, background, foreground };
    const resolved = createColorTheme(input);
    input.bgCap = 0.55;
    background.l = 0.3;
    foreground.h = 20;
    expect(resolved).toEqual(parameters);
    expect(Object.isFrozen(resolved)).toBe(true);
    expect(Object.isFrozen(resolved.background)).toBe(true);
    expect(Object.isFrozen(resolved.foreground)).toBe(true);
  });

  it('allows caps at the poles and powerless hue at the achromatic threshold', () => {
    const input = {
      ...parameters,
      background: { ...parameters.background, c: ACHROMATIC_EPSILON },
      bgCap: parameters.background.l,
      fgFloor: parameters.foreground.l,
    };
    expect(createColorTheme(input)).toEqual(input);
  });

  it.each([
    { neutralChroma: 0 }, { neutralChroma: -0.01 }, { neutralChroma: Infinity },
    { neutralChroma: NaN }, { bgCap: NaN }, { fgFloor: Infinity },
    { bgCap: 0.19 }, { fgFloor: 0.91 }, { bgCap: 0.62 }, { fgFloor: 0.47 },
    { background: parameters.foreground, foreground: parameters.background },
  ])('rejects invalid curve parameters %o', (overrides) => {
    expect(() => createColorTheme({ ...parameters, ...overrides })).toThrow(RangeError);
  });

  it.each([
    { l: -0.01 }, { l: 1.01 }, { l: NaN }, { l: Infinity },
    { c: -0.01 }, { c: NaN }, { c: Infinity },
    { h: -1 }, { h: 360 }, { h: Infinity }, { h: NaN, c: ACHROMATIC_EPSILON * 2 },
  ])('rejects invalid coordinates %o on either pole', (coordinates) => {
    for (const key of ['background', 'foreground'] as const) {
      const pole = { ...parameters[key], ...coordinates };
      expect(() => createColorTheme({ ...parameters, [key]: pole })).toThrow(RangeError);
    }
  });
});

describe('theme presets', () => {
  it.each([
    { theme: GRAPHITE_THEME, background: [24, 24, 24], foreground: [230, 230, 230] },
    { theme: COOL_REFERENCE_THEME, background: [22, 24, 29], foreground: [230, 232, 235] },
  ])('round-trips the palette starting at $background', ({ theme, background, foreground }) => {
    for (const [key, expected] of [['background', background], ['foreground', foreground]] as const) {
      const rgb = srgbToRgba(oklchToSrgb({ ...theme[key], alpha: 1 }));
      expect([rgb.r, rgb.g, rgb.b].map(Math.round)).toEqual(expected);
    }
  });

  it('keeps Graphite neutral and Cool Reference tinted under the same curve', () => {
    for (const key of ['background', 'foreground'] as const) {
      expect(GRAPHITE_THEME[key].h).toBeNaN();
      expect(COOL_REFERENCE_THEME[key].c).toBeGreaterThan(ACHROMATIC_EPSILON);
    }
    for (const key of ['neutralChroma', 'bgCap', 'fgFloor'] as const) {
      expect(GRAPHITE_THEME[key]).toBe(COOL_REFERENCE_THEME[key]);
    }
  });
});
