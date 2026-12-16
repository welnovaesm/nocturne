import { describe, expect, it } from 'vitest';
import {
  COOL_REFERENCE_THEME,
  GRAPHITE_THEME,
  createColorTheme,
  isInSrgbGamut,
  oklchToSrgb,
  rgbaToSrgb,
  srgbToOklch,
  srgbToRgba,
  transformColor,
  type ColorRole,
  type Rgba,
} from './index';

const grey = (v: number): Rgba => ({ r: v, g: v, b: v, a: 1 });
const perceptual = (color: Rgba) => srgbToOklch(rgbaToSrgb(color));
const sample = (l: number, c = 0, h = 200) =>
  srgbToRgba(oklchToSrgb({ space: 'oklch', l, c, h, alpha: 1 }));
const roles: ColorRole[] = ['background', 'foreground', 'border'];

function expectRgb(actual: Rgba, [r, g, b]: readonly [number, number, number], precision = 5) {
  expect(actual.r).toBeCloseTo(r, precision);
  expect(actual.g).toBeCloseTo(g, precision);
  expect(actual.b).toBeCloseTo(b, precision);
}

describe('transformColor', () => {
  it.each([
    { name: 'Graphite', theme: GRAPHITE_THEME, bg: [24, 24, 24], fg: [230, 230, 230] },
    { name: 'Cool Reference', theme: COOL_REFERENCE_THEME, bg: [22, 24, 29], fg: [230, 232, 235] },
  ] as const)('maps white backgrounds and black text to the $name endpoints', ({ theme, bg, fg }) => {
    expectRgb(transformColor(grey(255), 'background', theme), bg);
    expectRgb(transformColor(grey(0), 'foreground', theme), fg);
  });

  it('preserves already-dark backgrounds and light foregrounds, including fractional RGB', () => {
    const dark = { r: 28.25, g: 30, b: 32, a: 0.5 };
    const light = { r: 222, g: 223, b: 224.75, a: 0.87 };
    for (const theme of [GRAPHITE_THEME, COOL_REFERENCE_THEME]) {
      expect(transformColor(dark, 'background', theme)).toEqual(dark);
      expect(transformColor(light, 'foreground', theme)).toEqual(light);
    }
  });

  it('uses the supplied cap and floor rather than preset constants', () => {
    const theme = createColorTheme({ ...GRAPHITE_THEME, bgCap: 0.4, fgFloor: 0.7 });
    const bg = transformColor(sample(0.7), 'background', theme);
    const fg = transformColor(sample(0.35), 'foreground', theme);
    expect(perceptual(bg).l).toBeCloseTo((0.4 + theme.background.l) / 2, 7);
    expect(perceptual(fg).l).toBeCloseTo((0.7 + theme.foreground.l) / 2, 7);
  });

  it('maps borders from dark to light and light to dark without 8-bit rounding', () => {
    const light = transformColor(grey(0), 'border', GRAPHITE_THEME);
    const dark = transformColor(grey(255), 'border', GRAPHITE_THEME);
    expectRgb(light, [127.5, 127.5, 127.5]);
    expectRgb(dark, [51, 51, 51]);
    const middle = transformColor(sample(0.5), 'border', GRAPHITE_THEME);
    expect(perceptual(middle).l).toBeCloseTo((perceptual(light).l + perceptual(dark).l) / 2, 7);
  });

  it('tints neutral borders using both poles without a midpoint hue jump', () => {
    const border = (l: number) => transformColor(sample(l), 'border', COOL_REFERENCE_THEME);
    const a = border(0.499999);
    const b = border(0.500001);
    expect(a.b).toBeGreaterThan(a.r);
    expectRgb(a, [b.r, b.g, b.b], 3);
  });

  it.each(['background', 'foreground'] as const)('fades tint continuously at the %s boundary', role => {
    const theme = COOL_REFERENCE_THEME;
    const edge = role === 'background' ? theme.bgCap : theme.fgFloor;
    const input = sample(edge + (role === 'background' ? 1e-8 : -1e-8));
    const result = transformColor(input, role, theme);
    expectRgb(result, [input.r, input.g, input.b]);
  });

  it('fades tint toward the neutral chroma threshold and preserves in-gamut accent hues', () => {
    const theme = COOL_REFERENCE_THEME;
    const background = (c: number) => perceptual(transformColor(sample(0.8, c), 'background', theme));
    const below = background(theme.neutralChroma - 1e-7);
    const above = background(theme.neutralChroma + 1e-7);
    expect(below.c).toBeCloseTo(above.c, 6);
    expect(below.h).toBeCloseTo(above.h, 3);
    const accent = background(0.04);
    expect(accent.c).toBeCloseTo(0.04, 7);
    expect(accent.h).toBeCloseTo(200, 5);
  });

  it.each(roles)('is deterministic, pure and independent of source opacity for %s', role => {
    const source = Object.freeze({ r: 128.25, g: 128, b: 127.5, a: 0.12345 });
    const result = transformColor(source, role, COOL_REFERENCE_THEME);
    expect(result.a).toBe(source.a);
    expect(transformColor(source, role, COOL_REFERENCE_THEME)).toEqual(result);
    expect(transformColor({ ...source, a: 0 }, role, COOL_REFERENCE_THEME)).toEqual({ ...result, a: 0 });
  });

  it('maps saturated targets to finite sRGB for every role and preset', () => {
    for (const theme of [GRAPHITE_THEME, COOL_REFERENCE_THEME]) {
      for (const role of roles) {
        for (const r of [0, 127.5, 255]) {
          for (const g of [0, 127.5, 255]) {
            for (const b of [0, 127.5, 255]) {
              const result = transformColor({ r, g, b, a: 0.75 }, role, theme);
              expect(isInSrgbGamut(rgbaToSrgb(result))).toBe(true);
              expect(result.a).toBe(0.75);
            }
          }
        }
      }
    }
  });
});
