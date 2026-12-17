import { describe, expect, it } from 'vitest';
import { classifyVariable } from './variables';

describe('classifyVariable', () => {
  it.each([
    ['color', 'foreground'],
    ['background-color', 'background'],
    ['border-top-color', 'border'],
    ['border-inline-end-color', 'border'],
  ])('identifies a direct reference on %s', (property, role) => {
    expect(classifyVariable(property, ' /* note */ VAR( /* inner */ --Accent ) ')).toEqual({
      kind: 'longhand', role, form: 'single', names: ['--Accent'],
    });
  });

  it('preserves case, source order and repeated references including nested fallbacks', () => {
    const value = 'var(--ink, var(--Ink, rgb(var(--channels) / var(--ink))))';
    expect(classifyVariable('color', value)).toEqual({
      kind: 'longhand', role: 'foreground', form: 'fallback',
      names: ['--ink', '--Ink', '--channels', '--ink'],
    });
  });

  it('distinguishes an empty fallback from a direct reference', () => {
    expect(classifyVariable('color', 'var(--missing,)')?.form).toBe('fallback');
  });

  it('marks channel and opacity references as compound, not individual foreground colors', () => {
    expect(classifyVariable('color', 'rgba(var(--rgb), var(--opacity))')).toEqual({
      kind: 'longhand', role: 'foreground', form: 'compound', names: ['--rgb', '--opacity'],
    });
  });

  it.each([
    ['background', 'var(--surface)', 'background', 'single', ['--surface']],
    ['background', 'url("var(--fake)") var(--surface)', 'background', 'compound', ['--surface']],
    ['border', 'var(--width) solid red', 'border', 'compound', ['--width']],
    ['border-block-start', '1px solid var(--line)', 'border', 'compound', ['--line']],
    ['border-color', 'var(--a) var(--b)', 'border', 'compound', ['--a', '--b']],
    ['border-inline', 'var(--whole, 1px solid black)', 'border', 'fallback', ['--whole']],
  ] as const)('does not infer a color role from %s: %s', (property, value, family, form, names) => {
    expect(classifyVariable(property, value)).toEqual({ kind: 'shorthand', family, form, names });
  });

  it('keeps dependencies separate from consumers, including cyclic references', () => {
    expect(classifyVariable('--Theme', 'var(--主题, var(--Theme))')).toEqual({
      kind: 'dependency', form: 'fallback', names: ['--主题', '--Theme'],
    });
  });

  it.each(['box-shadow', 'border-width', 'border-radius', 'background-image', 'fill'])(
    'records unsupported %s without promoting it to a color role', property => {
      expect(classifyVariable(property, 'var(--something)')).toEqual({
        kind: 'unsupported', form: 'single', names: ['--something'],
      });
    },
  );

  it.each([
    '', '#fff', 'currentColor', '"var(--fake)"', '/* var(--fake) */', 'myvar(--fake)',
    'var (--ink)', 'var()', 'var(ink)', 'var(--)', 'var(--a --b)', 'var(--a', 'var(--a))',
    'var(--a, [x))', 'var(--a, var(bad))', 'var(--\\61 bc)', 'var(--a, url(bad url))',
  ])('declines absent, ambiguous or malformed input: %s', value => {
    expect(classifyVariable('color', value)).toBeNull();
  });
});
