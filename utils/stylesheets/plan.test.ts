import { afterEach, describe, expect, it, vi } from 'vitest';
import { COOL_REFERENCE_THEME, GRAPHITE_THEME, transformColor } from '../color';
import * as transform from '../color/transform';
import { createBatchPlanner, planDeclarations } from './plan';

function declarations(values: Record<string, string>, important = '') {
  const names = Object.keys(values);
  return {
    length: names.length,
    item: (index: number) => names[index]!,
    getPropertyValue: vi.fn((name: string) => values[name]!),
    getPropertyPriority: vi.fn((name: string) => name === important ? 'important' : ''),
  };
}

describe('createBatchPlanner', () => {
  afterEach(() => vi.restoreAllMocks());

  it('matches direct plans across roles, pass-throughs and skipped declarations', () => {
    const blocks = [
      declarations({ color: '#fff', 'background-color': '#fff', 'border-left-color': '#fff' }),
      declarations({ color: '#000', 'background-color': '#000', 'border-top-color': '#000' }),
      declarations({ color: 'var(--ink)', 'background-color': 'transparent', '--accent': '#123' }),
    ];
    for (const theme of [GRAPHITE_THEME, COOL_REFERENCE_THEME]) {
      const plan = createBatchPlanner(theme);
      for (const block of [...blocks, ...blocks]) {
        expect(plan(block)).toEqual(planDeclarations(block, theme));
      }
    }
  });

  it('reuses RGB across aliases and alpha without sharing mutable plan data', () => {
    const call = vi.spyOn(transform, 'transformColor');
    const plan = createBatchPlanner(GRAPHITE_THEME);
    const first = plan(declarations({ 'background-color': 'white' }))[0]!;
    const expected = { ...first.transformed, a: 0.38 };
    first.transformed.r = -1;
    const second = plan(declarations({ 'background-color': 'rgb(255 255 255 / 38%)' }, 'background-color'))[0]!;
    expect(second.transformed).toEqual(expected);
    expect(second.priority).toBe('important');
    second.transformed.g = -1;
    expect(plan(declarations({ 'background-color': '#fff' }))[0]!.transformed).toEqual({ ...expected, a: 1 });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('never rounds fractional inputs to a byte key', () => {
    const plan = createBatchPlanner(GRAPHITE_THEME);
    for (const value of ['rgb(17 39 46)', 'rgb(17.25 39 46)', 'rgb(17 39.5 46)', 'rgb(17 39 46.1)']) {
      const block = declarations({ color: value });
      expect(plan(block)).toEqual(planDeclarations(block, GRAPHITE_THEME));
    }
  });

  it('binds each batch to its own theme snapshot', () => {
    const parameters = { ...GRAPHITE_THEME };
    const graphite = createBatchPlanner(parameters);
    Object.assign(parameters, COOL_REFERENCE_THEME);
    const cool = createBatchPlanner(parameters);
    const block = declarations({ 'background-color': '#fff' });
    expect(graphite(block)).toEqual(planDeclarations(block, GRAPHITE_THEME));
    expect(cool(block)).toEqual(planDeclarations(block, COOL_REFERENCE_THEME));
  });

  it('stops admission at 256 keys, retains early entries, and starts new batches empty', () => {
    const call = vi.spyOn(transform, 'transformColor');
    const plan = createBatchPlanner(GRAPHITE_THEME);
    const block = (n: number) => declarations({ color: `#${n.toString(16).padStart(6, '0')}` });
    for (let i = 0; i < 256; i++) plan(block(i));
    plan(block(0));
    expect(call).toHaveBeenCalledTimes(256);
    plan(block(256));
    plan(block(256));
    plan(block(0));
    expect(call).toHaveBeenCalledTimes(258);
    createBatchPlanner(GRAPHITE_THEME)(block(0));
    expect(call).toHaveBeenCalledTimes(259);
  });
});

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
