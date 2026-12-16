import { describe, expect, it } from 'vitest';
import { compositeOver, contrastRatio, correctContrast, quantizeWithContrast } from './index';

const white = { r: 255, g: 255, b: 255, a: 1 } as const;

describe('quantizeWithContrast', () => {
  it('keeps the white-card correction neutral instead of rounding to failing #777', () => {
    const result = quantizeWithContrast({ r: 224, g: 224, b: 224, a: 1 }, white, 4.5);
    expect(result.color).toEqual({ r: 118, g: 118, b: 118, a: 1 });
    expect(result.ratio).toBeCloseTo(4.54222496, 7);
    expect(result.met).toBe(true);
  });

  it('repairs rounding even when the fractional input already passes', () => {
    const top = { r: 118.6, g: 118.6, b: 118.6, a: 1 };
    expect(correctContrast(top, white, 4.5).color).toEqual(top);
    expect(quantizeWithContrast(top, white, 4.5).color).toEqual({ r: 118, g: 118, b: 118, a: 1 });
  });

  it('uses ordinary rounding when it passes and reports the new ratio', () => {
    const top = Object.freeze({ r: 24.1, g: 50.7, b: 40.5, a: 0.92 });
    const result = quantizeWithContrast(top, white, 4.5);
    expect(result.color).toEqual({ r: 24, g: 51, b: 41, a: 0.92 });
    expect(result.ratio).toBe(contrastRatio(compositeOver(result.color, white), white));
    expect(result.met).toBe(true);
  });

  it('selects a nearby passing corner after composition, not the brightest corner', () => {
    const bg = { r: 85, g: 34, b: 0, a: 1 } as const;
    const result = quantizeWithContrast({ r: 0, g: 136, b: 34, a: 0.65 }, bg, 4.5);
    expect(result.color).toEqual({ r: 128, g: 237, b: 134, a: 0.65 });
    expect(result.ratio).toBeCloseTo(4.5139112, 7);
    expect(result.met).toBe(true);
  });

  it('rounds unreachable inputs without increasing opacity or claiming a pass', () => {
    const bg = { r: 32, g: 32, b: 32, a: 1 } as const;
    const result = quantizeWithContrast({ r: 254.7, g: 250.1, b: 255, a: 0.38 }, bg, 4.5);
    expect(result.color).toEqual({ r: 255, g: 250, b: 255, a: 0.38 });
    expect(result.ratio).toBe(contrastRatio(compositeOver(result.color, bg), bg));
    expect(result.met).toBe(false);
  });

  it('rejects invalid targets before rounding', () => {
    expect(() => quantizeWithContrast(white, white, NaN)).toThrow(RangeError);
  });

  it('preserves feasibility across the 4,096-pair RGB grid', () => {
    const cube = (n: number) => ({
      r: (n & 15) * 17,
      g: ((n >> 4) & 15) * 17,
      b: ((n >> 8) & 15) * 17,
      a: 1 as const,
    });
    for (let i = 0; i < 4096; i++) {
      const bg = cube(i);
      const top = { ...cube(i * 1453 + 127), a: [0.25, 0.65, 1, 1][i % 4]! };
      const minimum = [3, 4.5, 7][i % 3]!;
      const { color, ratio, met } = quantizeWithContrast(top, bg, minimum);
      expect([color.r, color.g, color.b].every(x => Number.isInteger(x) && x >= 0 && x <= 255)).toBe(true);
      expect(color.a).toBe(top.a);
      expect(ratio).toBe(contrastRatio(compositeOver(color, bg), bg));
      expect(met).toBe(ratio >= minimum);
      expect(met).toBe(correctContrast(top, bg, minimum).met);
    }
  });
});
