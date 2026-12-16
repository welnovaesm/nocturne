import { describe, expect, it } from 'vitest';
import {
  isInSrgbGamut,
  mapToSrgbGamut,
  oklchToSrgb,
  srgbToOklch,
  type Oklch,
  type Srgb,
} from './index';

function target(l: number, c: number, h: number, alpha = 1): Oklch {
  return { space: 'oklch', l, c, h, alpha };
}

describe('mapToSrgbGamut', () => {
  it.each([
    [-0.2, 0], [0, 0], [1, 1], [1.2, 1],
  ])('maps lightness %s to the exact endpoint without changing alpha', (l, channel) => {
    expect(mapToSrgbGamut(target(l, 0.4, 270, 0.37))).toEqual({
      space: 'srgb', r: channel, g: channel, b: channel, alpha: 0.37,
    });
  });

  it('returns the unrounded conversion for an in-gamut target', () => {
    const color = target(0.61, 0.05, 201.5, 0.12345);
    const encoded = oklchToSrgb(color);
    expect(isInSrgbGamut(encoded)).toBe(true);
    expect(mapToSrgbGamut(color)).toEqual(encoded);
  });

  it('accepts powerless hue and keeps a neutral grey neutral', () => {
    const grey = mapToSrgbGamut(target(0.5, 0, NaN));
    expect(isInSrgbGamut(grey)).toBe(true);
    expect(grey.r).toBeCloseTo(grey.g, 7);
    expect(grey.g).toBeCloseTo(grey.b, 7);
    expect(srgbToOklch(grey).l).toBeCloseTo(0.5, 7);
  });

  it('clips a just-outside target without reducing chroma when the error is imperceptible', () => {
    const color = srgbToOklch({ space: 'srgb', r: 1.001, g: 0.4, b: 0.2, alpha: 0.5 });
    const encoded = oklchToSrgb(color);
    expect(encoded.r).toBeGreaterThan(1);
    expect(mapToSrgbGamut(color)).toEqual({ ...encoded, r: 1 });
  });

  // Independent reference: Color.js 0.5.2, new Color('oklch', [l, c, h])
  //   .to('srgb').toGamut({ method: 'css' }).coords. No runtime dependency.
  it.each([
    [0.7, 0.4, 30, 1, 0.345135079, 0.264575112],
    [0.6, 0.4, 150, 0, 0.619899609, 0.212171458],
    [0.5, 0.32, 260, 0, 0.272463287, 0.994995200],
    [0.84, 0.34, 325, 1, 0.617210287, 1],
  ])('matches local MINDE for oklch(%s %s %s)', (l, c, h, r, g, b) => {
    const color = Object.freeze(target(l, c, h, 0.375));
    const result = mapToSrgbGamut(color);
    expect(result.r).toBeCloseTo(r, 8);
    expect(result.g).toBeCloseTo(g, 8);
    expect(result.b).toBeCloseTo(b, 8);
    expect(result.alpha).toBe(color.alpha);
    expect(mapToSrgbGamut(color)).toEqual(result);
    expect(mapToSrgbGamut({ ...color, alpha: 0 })).toEqual({ ...result, alpha: 0 });
  });

  it('preserves orange hue better than channel clipping for a saturated target', () => {
    const orange = target(0.52, 0.35, 45);
    const raw = oklchToSrgb(orange);
    expect(isInSrgbGamut(raw)).toBe(false);
    const clamp = (v: number) => Math.max(0, Math.min(1, v));
    const clipped = { ...raw, r: clamp(raw.r), g: clamp(raw.g), b: clamp(raw.b) };
    const error = (color: Srgb) => Math.abs(srgbToOklch(color).h - orange.h);
    expect(error(mapToSrgbGamut(orange))).toBeLessThan(error(clipped));
  });

  it('round-trips the sRGB cube including faces and edges', () => {
    for (const r of [0, 0.25, 0.5, 0.75, 1]) {
      for (const g of [0, 0.25, 0.5, 0.75, 1]) {
        for (const b of [0, 0.25, 0.5, 0.75, 1]) {
          const mapped = mapToSrgbGamut(srgbToOklch({ space: 'srgb', r, g, b, alpha: 1 }));
          expect(isInSrgbGamut(mapped)).toBe(true);
          expect(mapped.r).toBeCloseTo(r, 6);
          expect(mapped.g).toBeCloseTo(g, 6);
          expect(mapped.b).toBeCloseTo(b, 6);
        }
      }
    }
  });

  it('bounds all channels across hues, extreme chroma and near-endpoint lightness', () => {
    for (const l of [0.00001, 0.1, 0.5, 0.9, 0.99999]) {
      for (const c of [0.02, 0.3, 1, 10]) {
        for (let h = 0; h < 360; h += 15) {
          const mapped = mapToSrgbGamut(target(l, c, h, 0.38));
          expect(isInSrgbGamut(mapped)).toBe(true);
          expect(mapped.alpha).toBe(0.38);
        }
      }
    }
    expect(isInSrgbGamut(mapToSrgbGamut(target(0.5, Number.MAX_VALUE, 42)))).toBe(true);
  });
});
