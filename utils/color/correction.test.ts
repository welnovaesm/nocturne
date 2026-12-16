import { describe, expect, it } from 'vitest';
import {
  compositeOver,
  contrastRatio,
  correctContrast,
  isInSrgbGamut,
  rgbaToSrgb,
  type OpaqueRgba,
  type Rgba,
} from './index';

const grey = (v: number): OpaqueRgba => ({ r: v, g: v, b: v, a: 1 });
const black = grey(0);
const white = grey(255);
const ratio = (top: Rgba, backdrop: OpaqueRgba) => contrastRatio(compositeOver(top, backdrop), backdrop);

describe('correctContrast', () => {
  it.each([NaN, Infinity, -Infinity, 0.99, 21.01])('rejects invalid minimum %s even for black on white', minimum => {
    expect(() => correctContrast(black, white, minimum)).toThrow(RangeError);
  });

  it('leaves passing colors unchanged, including exact threshold equality', () => {
    const top = Object.freeze({ r: 131.25, g: 173, b: 231, a: 0.87 });
    const measured = ratio(top, black);
    expect(correctContrast(top, black, measured)).toEqual({ color: top, ratio: measured, met: true });
    expect(correctContrast(black, black, 1)).toEqual({ color: black, ratio: 1, met: true });
  });

  it('corrects a near miss that would round up to 4.50, and stops once it passes', () => {
    const top = grey(118.7);
    expect(ratio(top, white)).toBeLessThan(4.5);
    const result = correctContrast(top, white, 4.5);
    expect(result.met).toBe(true);
    expect(result.ratio).toBeGreaterThanOrEqual(4.5);
    expect(result.ratio).toBeLessThan(4.501);
    expect(result.color.r).toBeGreaterThan(118.6);
    expect(correctContrast(result.color, white, 4.5)).toEqual(result);
  });

  it('can return the exact black and white endpoints at 21:1', () => {
    expect(correctContrast(grey(119), white, 21)).toEqual({ color: black, ratio: 21, met: true });
    expect(correctContrast(grey(119), black, 21)).toEqual({ color: white, ratio: 21, met: true });
  });

  it('darkens a light label without changing the amber warning background', () => {
    const amber = Object.freeze({ r: 229, g: 174, b: 34, a: 1 });
    const result = correctContrast(grey(230), amber, 4.5);
    expect(result.met).toBe(true);
    expect(result.color.r).toBeCloseTo(72.47, 1);
    expect(result.ratio).toBeCloseTo(4.5, 3);
  });

  it('lightens saturated blue on Graphite without discarding its color', () => {
    const result = correctContrast({ ...black, b: 255 }, grey(24), 4.5);
    expect(result.met).toBe(true);
    expect(result.color.b).toBeGreaterThan(result.color.g);
    expect(result.color.g).toBeGreaterThan(result.color.r);
    expect(result.ratio).toBeCloseTo(4.5, 3);
  });

  it('chooses the nearer passing grey in either direction on the same backdrop', () => {
    const backdrop = grey(119);
    expect(correctContrast(grey(85), backdrop, 3).color.r).toBeCloseTo(46.76, 1);
    expect(correctContrast(grey(153), backdrop, 3).color.r).toBeCloseTo(211.29, 1);
  });

  it('compares visible changes, not raw RGB or uncomposited OKLab distances', () => {
    // Both ~49 and ~202 pass. The latter is closer in raw OKLab, the former after compositing.
    const top = { ...grey(122), a: 0.65 };
    const result = correctContrast(top, grey(119), 2);
    expect(result.color.r).toBeCloseTo(48.74, 1);
    expect(result.color.a).toBe(top.a);
    expect(result.ratio).toBeCloseTo(2, 3);
  });

  it.each([
    { top: { ...white, a: 0.38 }, minimum: 4.5 },
    { top: { r: 13, g: 110, b: 253, a: 0.25 }, minimum: 3 },
    { top: { ...grey(88), a: 0 }, minimum: 1.01 },
    { top: grey(5), minimum: 21 },
  ])('reports the original ratio when $minimum is unreachable at fixed alpha', ({ top, minimum }) => {
    const backdrop = grey(32);
    expect(correctContrast(top, backdrop, minimum)).toEqual({
      color: top, ratio: ratio(top, backdrop), met: false,
    });
  });

  it('agrees with fixed-alpha feasibility bounds across backdrops, targets and opacities', () => {
    for (const backdrop of [black, grey(32), grey(119), white, { r: 12, g: 160, b: 201, a: 1 } as const]) {
      for (const a of [0, 0.25, 0.65, 1]) {
        const ceiling = Math.max(ratio({ ...black, a }, backdrop), ratio({ ...white, a }, backdrop));
        const top = Object.freeze({ r: 180, g: 25.5, b: 125, a });
        for (const minimum of [1, 3, 4.5, 7, 21]) {
          const result = correctContrast(top, backdrop, minimum);
          expect(result.met).toBe(ceiling >= minimum);
          expect(result.ratio).toBe(ratio(result.color, backdrop));
          expect(result.met).toBe(result.ratio >= minimum);
          expect(result.color.a).toBe(a);
          expect(isInSrgbGamut(rgbaToSrgb(result.color))).toBe(true);
          if (!result.met || ratio(top, backdrop) >= minimum) expect(result.color).toEqual(top);
        }
      }
    }
  });
});
