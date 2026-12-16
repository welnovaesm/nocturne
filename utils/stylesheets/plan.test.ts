import { describe, expect, it, vi } from 'vitest';
import { COOL_REFERENCE_THEME, GRAPHITE_THEME, transformColor } from '../color';
import { planDeclarations } from './plan';

function declarations(values: Record<string, string>, important = '') {
  const names = Object.keys(values);
  return {
    length: names.length,
    item: (index: number) => names[index]!,
    getPropertyValue: vi.fn((name: string) => values[name]!),
    getPropertyPriority: vi.fn((name: string) => name === important ? 'important' : ''),
  };
}

describe('planDeclarations', () => {
  it('keeps CSSOM order, original values and individual priorities for changed longhands', () => {
    const style = declarations({
      'background-color': 'rgb(255, 255, 255)',
      padding: '1rem',
      color: '#000',
      'border-inline-end-color': '#abc',
    }, 'color');
    const plan = planDeclarations(style, GRAPHITE_THEME);
    expect(plan.map(({ property, role, value, priority }) => [property, role, value, priority])).toEqual([
      ['background-color', 'background', 'rgb(255, 255, 255)', ''],
      ['color', 'foreground', '#000', 'important'],
      ['border-inline-end-color', 'border', '#abc', ''],
    ]);
    expect(plan[1]!.original).toEqual({ r: 0, g: 0, b: 0, a: 1 });
    for (const { original, role, transformed } of plan) {
      expect(transformed).toEqual(transformColor(original, role, GRAPHITE_THEME));
    }
  });

  it('does not read values for properties without a role or priorities for skipped values', () => {
    const style = declarations({ '--surface': '#fff', fill: '#fff', color: 'var(--ink)', width: '0' });
    expect(planDeclarations(style, GRAPHITE_THEME)).toEqual([]);
    expect(style.getPropertyValue.mock.calls).toEqual([['color']]);
    expect(style.getPropertyPriority).not.toHaveBeenCalled();
  });

  it('plans the same article background and text for white and #fff', () => {
    for (const theme of [GRAPHITE_THEME, COOL_REFERENCE_THEME]) {
      const article = (background: string) => planDeclarations(
        declarations({ 'background-color': background, color: '#22201f' }), theme,
      );
      const named = article('white');
      const hex = article('#fff');
      expect(named.map(change => change.property)).toEqual(['background-color', 'color']);
      expect(named[0]).toEqual({ ...hex[0], value: 'white' });
      expect(named[1]).toEqual(hex[1]);
    }
  });

  it('preserves unresolved, unsupported, malformed and CSS-wide values', () => {
    for (const value of ['', 'var(--surface, #fff)', 'currentColor', 'inherit', 'unset', 'initial',
      'revert', 'revert-layer', 'Canvas', '#ggg', 'rgb(var(--rgb))', 'color-mix(in srgb, red, blue)']) {
      const style = declarations({ 'background-color': value });
      expect(planDeclarations(style, GRAPHITE_THEME), value).toEqual([]);
    }
  });

  it('omits transparent resets and exact foreground and background pass-throughs', () => {
    const style = declarations({
      color: '#fff',
      'background-color': '#121212',
      'border-top-color': '#ff000000',
      'border-bottom-color': 'rgba(0, 0, 0, 0)',
      'border-right-color': 'transparent',
    });
    expect(planDeclarations(style, COOL_REFERENCE_THEME)).toEqual([]);
    expect(style.getPropertyPriority).not.toHaveBeenCalled();
  });

  it('preserves fractional channels and alpha without correcting against an assumed surface', () => {
    const style = declarations({ color: 'rgb(17.5 39 46 / 0.38)' });
    const original = { r: 17.5, g: 39, b: 46, a: 0.38 };
    const change = planDeclarations(style, COOL_REFERENCE_THEME)[0]!;
    expect(change.original).toEqual(original);
    expect(change.transformed).toEqual(transformColor(original, 'foreground', COOL_REFERENCE_THEME));
    expect(change.transformed.a).toBe(0.38);
    expect(Number.isInteger(change.transformed.r)).toBe(false);
  });

  it('leaves a CSS declaration block intact and respects the supplied palette', () => {
    const style = document.createElement('div').style;
    style.setProperty('background-color', '#fff', 'important');
    const before = style.cssText;
    const graphite = planDeclarations(style, GRAPHITE_THEME);
    const cool = planDeclarations(style, COOL_REFERENCE_THEME);
    expect(graphite[0]!.priority).toBe('important');
    expect(graphite[0]!.transformed).not.toEqual(cool[0]!.transformed);
    expect(planDeclarations(style, GRAPHITE_THEME)).toEqual(graphite);
    expect(style.cssText).toBe(before);
  });
});
