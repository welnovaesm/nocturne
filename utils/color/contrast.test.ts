import { describe, expect, expectTypeOf, it } from 'vitest';
import { compositeOver, contrastRatio, type OpaqueRgba, type Rgba } from './index';

const grey = (value: number): OpaqueRgba => ({ r: value, g: value, b: value, a: 1 });
const black = grey(0);
const white = grey(255);

describe('compositeOver', () => {
  it('leaves the backdrop visible under a transparent source', () => {
    const backdrop = grey(32);
    expect(compositeOver({ r: 255, g: 64, b: 0, a: 0 }, backdrop)).toEqual(backdrop);
  });

  it('replaces the backdrop with an opaque source', () => {
    const top = { r: 18.5, g: 90, b: 200, a: 1 };
    expect(compositeOver(top, white)).toEqual(top);
  });

  it('blends each encoded channel without mutation or integer rounding', () => {
    const top = Object.freeze({ r: 255, g: 0, b: 100.5, a: 0.25 });
    const backdrop = Object.freeze({ r: 0, g: 200, b: 20, a: 1 });
    expect(compositeOver(top, backdrop)).toEqual({ r: 63.75, g: 150, b: 40.125, a: 1 });
  });

  it('resolves a stack bottom to top and measures text against the card, not the page', () => {
    const card = compositeOver({ ...white, a: 0.5 }, black);
    const text = compositeOver({ ...black, a: 0.5 }, card);
    expect(card).toEqual(grey(127.5));
    expect(text).toEqual(grey(63.75));
    expect(contrastRatio(text, card)).toBeCloseTo(2.61748, 4);
  });
});

describe('contrastRatio', () => {
  it('returns the WCAG extremes and is symmetric', () => {
    expect(contrastRatio(black, white)).toBe(21);
    expect(contrastRatio(white, black)).toBe(21);
    expect(contrastRatio(grey(128), grey(128))).toBe(1);
    expect(contrastRatio(grey(80), grey(170))).toBe(contrastRatio(grey(170), grey(80)));
  });

  it('weights the linear red, green and blue primaries independently', () => {
    expect(contrastRatio({ ...black, r: 255 }, black)).toBeCloseTo(5.252, 10);
    expect(contrastRatio({ ...black, g: 255 }, black)).toBeCloseTo(15.304, 10);
    expect(contrastRatio({ ...black, b: 255 }, black)).toBeCloseTo(2.444, 10);
  });

  it('uses the linear segment of the sRGB transfer function below 0.04045', () => {
    expect(contrastRatio(grey(10.25), black)).toBeCloseTo(1.0622230316, 9);
  });

  it('does not round a near miss up to 4.5:1', () => {
    const ratio = contrastRatio(grey(118.7), white);
    expect(ratio).toBeCloseTo(4.4972098733, 9);
    expect(ratio).toBeLessThan(4.5);
    expect(contrastRatio(grey(118), white)).toBeGreaterThan(4.5);
  });

  it('reproduces the lab ceiling for 38% white over #202020', () => {
    const page = grey(32);
    const visible = compositeOver({ ...white, a: 0.38 }, page);
    expect(contrastRatio(visible, page)).toBeCloseTo(3.5231046926, 9);
  });

  it('detects the static theme regression on white benchmark cards', () => {
    const text = grey(224);
    expect(contrastRatio(text, white)).toBeCloseTo(1.3200835341, 9);
    expect(contrastRatio(text, grey(18))).toBeGreaterThan(4.5);
  });

  it('requires resolved colors for the backdrop and both contrast inputs', () => {
    expectTypeOf<Rgba>().not.toMatchTypeOf<Parameters<typeof compositeOver>[1]>();
    expectTypeOf<Rgba>().not.toMatchTypeOf<Parameters<typeof contrastRatio>[0]>();
    expectTypeOf<Rgba>().not.toMatchTypeOf<Parameters<typeof contrastRatio>[1]>();
  });
});
