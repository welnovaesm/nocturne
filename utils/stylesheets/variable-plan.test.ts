import { describe, expect, it, vi } from 'vitest';
import { COOL_REFERENCE_THEME, GRAPHITE_THEME, transformColor } from '../color';
import { createBatchPlanner, type DeclarationSource } from './plan';
import { planScope, planVariables } from './variable-plan';

// CSSOM can expose shorthand getters without enumerating the shorthand name.
function block(values: Record<string, string>, important = ''): DeclarationSource {
  const keys = Object.keys(values).filter(k => !['background', 'border', 'border-color'].includes(k));
  return Object.freeze({
    length: keys.length,
    item: (i: number) => keys[i]!,
    getPropertyValue: (name: string) => values[name] ?? '',
    getPropertyPriority: (name: string) => name === important ? 'important' : '',
  });
}

const plan = (...styles: DeclarationSource[]) => planVariables(styles, GRAPHITE_THEME, new Set());
const empty = { definitions: [], consumers: [], collision: false };

describe('planScope', () => {
  it('matches both standalone planners in CSSOM order across a single-use scope', () => {
    const a = block({ color: 'black', '--paper': 'white', '--line': '#ccc' }, 'color');
    const b = block({ background: 'var(--paper)', 'border-color': 'var(--line)' });
    const c = block({ '--paper': '#eee', 'background-color': '#fff' }, '--paper');
    for (const theme of [GRAPHITE_THEME, COOL_REFERENCE_THEME]) {
      const styles = [a, b, c, a];
      const excluded = new Set(['--line']);
      const scope = planScope(styles.values(), theme, excluded);
      const literal = createBatchPlanner(theme);
      expect([...scope.literals]).toEqual([[a, literal(a)], [c, literal(c)]]);
      expect(scope.variables).toEqual(planVariables(styles, theme, excluded));
      expect(scope.variables.definitions[1]!.priority).toBe('important');
    }
  });

  it('reads a longhand once and skips irrelevant shorthands and unused definition priorities', () => {
    const source = block({ '--unused': 'white', color: 'black', fill: 'red' });
    const style = {
      ...source,
      get cssText(): string { throw new Error('unexpected serialization'); },
      item: vi.fn(source.item),
      getPropertyValue: vi.fn(source.getPropertyValue),
      getPropertyPriority: vi.fn(source.getPropertyPriority),
    };
    const result = planScope([style], GRAPHITE_THEME, new Set());
    expect(result.literals.get(style)).toHaveLength(1);
    expect(style.item).toHaveBeenCalledTimes(3);
    expect(style.getPropertyValue.mock.calls).toEqual([['--unused'], ['color'], ['fill']]);
    expect(style.getPropertyPriority.mock.calls).toEqual([['color']]);
  });

  it('checks complete shorthand getters even with empty CSSOM longhands', () => {
    const style = { ...block({ '--paper': 'white', '--line': '#ccc', 'background-color': '',
      'border-top-color': '', background: 'var(--paper)', border: '1px solid var(--line)' }), cssText: '' };
    const result = planScope([style], GRAPHITE_THEME, new Set());
    expect(result.variables.consumers.map(c => c.property)).toEqual(['background', 'border']);
    expect(result.literals.size).toBe(0);
  });

  it.each(['fill', 'background', 'border-color', 'border'])('keeps all literals on a %s namespace collision', property => {
    const a = block({ color: 'black', [property]: 'var(--nocturne-background--paper)', 'background-color': '#eee' });
    const b = block({ '--paper': 'white', color: '#222' });
    const result = planScope([a, b], GRAPHITE_THEME, new Set());
    expect(result.variables).toEqual({ ...empty, collision: true });
    const literal = createBatchPlanner(GRAPHITE_THEME);
    expect([...result.literals]).toEqual([[a, literal(a)], [b, literal(b)]]);
  });
});

describe('planVariables', () => {
  it('keeps definitions in their original blocks and distinguishes roles and priorities', () => {
    const first = block({ '--Paper': '#fff', '--paper': '#000', '--unused': '#09f' }, '--Paper');
    const second = block({ '--Paper': '#111' });
    const button = block({ color: 'var(--Paper)', 'background-color': 'var(--Paper)' }, 'color');
    const result = plan(button, first, second, button);
    expect(result.definitions.map(d => [d.style, d.target, d.priority])).toEqual([
      [first, '--nocturne-foreground--Paper', 'important'],
      [second, '--nocturne-foreground--Paper', ''],
      [first, '--nocturne-background--Paper', 'important'],
      [second, '--nocturne-background--Paper', ''],
    ]);
    expect(result.definitions[0]!.replacement).toBe('#fff');
    expect(result.definitions[3]!.replacement).toBe('#111');
    expect(result.consumers[0]).toEqual({ style: button, property: 'color', target: 'color',
      priority: 'important', value: 'var(--Paper)', role: 'foreground',
      replacement: 'var(--nocturne-foreground--Paper,var(--Paper))' });
    expect(result.consumers[1]!.priority).toBe('');
  });

  it('propagates roles through aliases and shares each variant across consumers', () => {
    const defs = block({ '--base': '#fff', '--left': 'var(--base)', '--right': 'var(--base)' });
    const result = plan(defs, block({ background: 'var(--left)' }), block({ background: 'var(--right)' }));
    expect(result.definitions.map(d => d.property)).toEqual(['--base', '--left', '--right']);
    expect(result.definitions[1]!.replacement).toBe('var(--nocturne-background--base,var(--base))');
    expect(result.consumers).toHaveLength(2);
  });

  it('preserves the ordered alternatives and CSS-wide resets in table text', () => {
    const result = plan(block({ '--state': 'initial', '--type': 'unset', '--base': '#000',
      color: 'var(--state, var(--type, var(--base)))' }));
    expect(result.definitions.slice(0, 2).map(d => d.replacement)).toEqual(['initial', 'unset']);
    expect(result.consumers[0]!.replacement).toBe(
      'var(--nocturne-foreground--state,var(--state,var(--nocturne-foreground--type,var(--type,var(--nocturne-foreground--base,var(--base))))))',
    );
  });

  it('supports only complete known shorthand shapes and keeps the border prefix', () => {
    const result = plan(block({ '--line': '#ccc', '--paper': 'white' }),
      block({ 'background-color': '', background: 'var(--paper)' }),
      block({ 'border-left-color': '', border: '1px solid var(--line)' }, 'border'),
      block({ 'border-color': 'var(--line)' }));
    expect(result.consumers.map(c => c.property)).toEqual(['background', 'border', 'border-color']);
    expect(result.consumers[1]).toMatchObject({ priority: 'important',
      replacement: '1px solid var(--nocturne-border--line,var(--line))' });
    expect(result.definitions).toHaveLength(2);
  });

  it('skips mixed physical and logical borders without dropping unrelated consumers', () => {
    const result = plan(block({ '--line': '#ccc', '--text': 'black', color: 'var(--text)',
      'border-left-color': '', 'border-inline-start-color': 'var(--line)', border: '1px solid var(--line)' }));
    expect(result.consumers.map(c => c.property)).toEqual(['color']);
    expect(result.definitions.map(d => d.property)).toEqual(['--text']);
  });

  it('preserves fractional input and alpha and uses the supplied palette', () => {
    const style = block({ '--paper': 'rgb(250.5 250 250 / 38%)', background: 'var(--paper)' });
    for (const theme of [GRAPHITE_THEME, COOL_REFERENCE_THEME]) {
      const { r, g, b } = transformColor({ r: 250.5, g: 250, b: 250, a: 0.38 }, 'background', theme);
      const result = planVariables([style], theme, new Set());
      expect(result.definitions[0]!.replacement).toBe(`rgba(${r}, ${g}, ${b}, 0.38)`);
    }
  });

  it('omits unchanged consumers, including those seen first as a fallback dependency', () => {
    const defs = block({ '--keep': '#111', '--other': '#fff', '--clear': 'transparent' });
    const keep = block({ background: 'var(--keep)' });
    expect(plan(defs, keep, block({ background: 'var(--clear)' }))).toEqual(empty);
    const fallback = block({ background: 'var(--other,var(--keep))' });
    expect(plan(defs, keep, fallback)).toEqual(plan(defs, fallback, keep));
    expect(plan(defs, fallback, keep).consumers).toHaveLength(1);
  });

  it.each(['currentColor', '10px', '', 'var(--missing)', 'var(--a)', 'var(--b)', 'url(img.png)'])(
    'rejects the entire affected path on an unsafe override (%s) but retains siblings', value => {
      const root = block({ '--a': 'var(--base)', '--b': 'var(--a)', '--base': '#fff', '--ok': '#111' });
      const result = plan(root, block({ '--a': value }), block({ background: 'var(--a)', color: 'var(--ok)' }));
      expect(result.definitions.map(d => d.property)).toEqual(['--ok']);
      expect(result.consumers.map(c => c.property)).toEqual(['color']);
    },
  );

  it('does not turn unclassified components or partial shorthands into colors', () => {
    expect(plan(block({ '--a': 'white', '--width': '1px', 'background-color': '',
      background: 'url(img.png) var(--a)', border: 'var(--width) solid var(--a)',
      'border-color': 'var(--a) red', color: 'rgba(var(--a),.5)', fill: 'var(--a)' }))).toEqual(empty);
  });

  it.each(['var(--a,)', 'var(--a,#fff)', 'var(--a,var(--missing))', 'var(--a,rgb(var(--a)))'])(
    'declines incomplete or unsupported fallback chains: %s', background => {
      expect(plan(block({ '--a': '#fff', background }))).toEqual(empty);
    },
  );

  it('requires registration exclusions even when a literal is locally available', () => {
    const style = block({ '--local': 'white', '--alias': 'var(--local)', background: 'var(--alias)' });
    expect(planVariables([style], GRAPHITE_THEME, new Set(['--local']))).toEqual(empty);
  });

  it('declines the scope on namespace collisions in definitions, references or registrations', () => {
    const style = block({ '--a': 'white', background: 'var(--a)' });
    const collision = { ...empty, collision: true };
    expect(plan(style, block({ '--nocturne-background--a': 'red' }))).toEqual(collision);
    expect(plan(style, block({ fill: 'var(--nocturne-background--a)' }))).toEqual(collision);
    expect(planVariables([style], GRAPHITE_THEME, new Set(['--nocturne-background--a']))).toEqual(collision);
  });

  it('bounds dependency descent without emitting a partial chain', () => {
    const values: Record<string, string> = { '--100': '#fff', background: 'var(--0)' };
    for (let i = 0; i < 100; i++) values[`--${i}`] = `var(--${i + 1})`;
    expect(plan(block(values))).toEqual(empty);
  });
});
