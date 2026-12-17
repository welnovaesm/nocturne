import { afterEach, describe, expect, it, vi } from 'vitest';
import { GRAPHITE_THEME } from '../color';
import { planVariables } from './variable-plan';
import { createVariableWriter } from './variable-writer';

function block(css: string) {
  const style = document.createElement('div').style;
  style.cssText = css;
  return style;
}

function fixture() {
  const defs = block('--ink: black; --paper: white !important');
  const text = block('color: var(--ink) !important');
  const card = block('background-color: var(--paper)');
  const styles = [defs, text, card];
  const snapshot = () => styles.map(s => s.cssText);
  const plan = planVariables(styles, GRAPHITE_THEME, new Set());
  const writer = createVariableWriter();
  return { defs, text, card, plan, writer, snapshot, before: snapshot() };
}

const denied = () => { throw new DOMException('read only', 'NoModificationAllowedError'); };
const clean = (restored: number) => ({ restored, conflicts: 0, pending: 0 });
afterEach(() => vi.restoreAllMocks());

describe('createVariableWriter', () => {
  it('writes definitions first, keeps priorities and unwinds in reverse exactly once', () => {
    const { defs, text, card, plan, writer, snapshot, before } = fixture();
    const define = vi.spyOn(defs, 'setProperty');
    const redirect = vi.spyOn(text, 'setProperty');
    const last = vi.spyOn(card, 'setProperty');
    const remove = vi.spyOn(defs, 'removeProperty');
    expect(writer.apply(plan)).toEqual({ status: 'applied', writes: 4, rollback: null });
    expect(define.mock.invocationCallOrder[1]).toBeLessThan(redirect.mock.invocationCallOrder[0]!);
    expect(defs.getPropertyPriority('--nocturne-background--paper')).toBe('important');
    expect(text.getPropertyPriority('color')).toBe('important');
    expect(text.color).toContain('--nocturne-foreground--ink');
    expect(writer.apply(plan).status).toBe('busy');
    expect(writer.restore()).toEqual(clean(4));
    expect(last.mock.invocationCallOrder[1]).toBeLessThan(redirect.mock.invocationCallOrder[1]!);
    expect(redirect.mock.invocationCallOrder[1]).toBeLessThan(remove.mock.invocationCallOrder[0]!);
    expect(remove.mock.calls.map(([name]) => name)).toEqual(['--nocturne-background--paper', '--nocturne-foreground--ink']);
    expect(snapshot()).toEqual(before);
    expect(writer.restore()).toEqual(clean(0));
    expect(writer.apply(plan).status).toBe('applied');
    expect(writer.restore()).toEqual(clean(4));
  });

  it('does not activate empty, incomplete or namespace-conflicted plans', () => {
    const { plan, writer, snapshot, before } = fixture();
    expect(writer.apply(planVariables([], GRAPHITE_THEME, new Set())).status).toBe('empty');
    expect(writer.apply({ ...plan, definitions: [] }).status).toBe('stale');
    expect(writer.apply({ ...plan, consumers: [] }).status).toBe('stale');
    expect(writer.apply({ ...plan, collision: true }).status).toBe('blocked');
    expect(snapshot()).toEqual(before);
  });

  it.each(['source', 'priority', 'consumer', 'occupied', 'detached'])('preflights the whole batch: %s', reason => {
    const { defs, card, plan, writer, snapshot } = fixture();
    if (reason === 'source') defs.setProperty('--ink', 'red');
    if (reason === 'priority') defs.setProperty('--paper', 'white');
    if (reason === 'consumer') card.setProperty('background-color', 'red');
    if (reason === 'occupied') defs.setProperty('--nocturne-background--paper', 'blue');
    if (reason === 'detached') Object.defineProperty(card, 'parentRule', { value: { parentStyleSheet: null } });
    const edited = snapshot();
    const set = vi.spyOn(defs, 'setProperty');
    expect(writer.apply(plan)).toEqual({ status: 'stale', writes: 0, rollback: null });
    expect(set).not.toHaveBeenCalled();
    expect(snapshot()).toEqual(edited);
  });

  it('scans a shared block once before writing, including empty-valued targets', () => {
    const { defs, plan, writer } = fixture();
    const target = plan.definitions[1]!.target;
    defs.setProperty(target, 'placeholder');
    const read = defs.getPropertyValue.bind(defs);
    vi.spyOn(defs, 'getPropertyValue').mockImplementation(name => name === target ? '' : read(name));
    const item = vi.spyOn(defs, 'item');
    const set = vi.spyOn(defs, 'setProperty');
    expect(writer.apply(plan)).toEqual({ status: 'stale', writes: 0, rollback: null });
    expect(item).toHaveBeenCalledTimes(defs.length);
    expect(set).not.toHaveBeenCalled();
  });

  it('detects a same-length target substitution between definition writes', () => {
    const { defs, plan, writer } = fixture();
    const target = plan.definitions[1]!.target;
    defs.setProperty('--other', 'red');
    const write = defs.setProperty.bind(defs);
    vi.spyOn(defs, 'setProperty').mockImplementationOnce((...args) => {
      write(...args);
      defs.removeProperty('--other');
      write(target, 'pink');
    });
    expect(writer.apply(plan)).toEqual({ status: 'stale', writes: 1, rollback: clean(1) });
    expect(defs.getPropertyValue(target)).toBe('pink');
    expect(defs.getPropertyValue(plan.definitions[0]!.target)).toBe('');
  });

  it('does not carry a preflight index into another activation', () => {
    const { defs, plan, writer } = fixture();
    expect(writer.apply(plan).status).toBe('applied');
    expect(writer.restore()).toEqual(clean(4));
    defs.setProperty(plan.definitions[1]!.target, 'purple');
    expect(writer.apply(plan)).toEqual({ status: 'stale', writes: 0, rollback: null });
  });

  it('rechecks consumers after preflight and preserves a late edit', () => {
    const { defs, text, card, plan, writer, before } = fixture();
    const write = text.setProperty.bind(text);
    vi.spyOn(text, 'setProperty').mockImplementationOnce((...args) => {
      write(...args);
      card.setProperty('background-color', 'red');
    });
    expect(writer.apply(plan)).toEqual({ status: 'stale', writes: 3, rollback: clean(3) });
    expect([defs.cssText, text.cssText]).toEqual(before.slice(0, 2));
    expect(card.backgroundColor).toBe('red');
  });

  it('keeps a written definition in the rollback log if the first readback throws', () => {
    const { defs, plan, writer, snapshot, before } = fixture();
    const write = defs.setProperty.bind(defs);
    vi.spyOn(defs, 'setProperty').mockImplementationOnce((...args) => {
      write(...args);
      vi.spyOn(defs, 'getPropertyValue').mockImplementationOnce(denied);
    });
    expect(writer.apply(plan)).toMatchObject({ status: 'failed', rollback: clean(1) });
    expect(snapshot()).toEqual(before);
  });

  it('never redirects consumers after a silently rejected definition', () => {
    const { defs, text, plan, writer, snapshot, before } = fixture();
    const write = defs.setProperty.bind(defs);
    vi.spyOn(defs, 'setProperty').mockImplementationOnce(write).mockImplementationOnce(() => {});
    const consumer = vi.spyOn(text, 'setProperty');
    expect(writer.apply(plan)).toEqual({ status: 'failed', writes: 1, rollback: clean(1) });
    expect(consumer).not.toHaveBeenCalled();
    expect(snapshot()).toEqual(before);
  });

  it.each(['ignored', 'denied'])('rolls back earlier redirects and definitions after an %s write', kind => {
    const { card, plan, writer, snapshot, before } = fixture();
    vi.spyOn(card, 'setProperty').mockImplementationOnce(kind === 'denied' ? denied : () => {});
    expect(writer.apply(plan)).toEqual({ status: 'failed', writes: 3, rollback: clean(3) });
    expect(snapshot()).toEqual(before);
    expect(writer.restore()).toEqual(clean(0));
  });

  it('retains definitions for a failed consumer rollback until cleanup can be retried', () => {
    const { defs, text, card, plan, writer, snapshot, before } = fixture();
    const write = text.setProperty.bind(text);
    vi.spyOn(text, 'setProperty').mockImplementationOnce(write).mockImplementationOnce(denied);
    vi.spyOn(card, 'setProperty').mockImplementationOnce(denied);
    expect(writer.apply(plan).rollback).toEqual({ ...clean(0), pending: 3 });
    expect(defs.length).toBe(4);
    expect(writer.apply(plan).status).toBe('busy');
    expect(writer.restore()).toEqual(clean(3));
    expect(snapshot()).toEqual(before);
  });

  it('retries a silently ignored removal without replaying restored consumers', () => {
    const { defs, text, plan, writer, snapshot, before } = fixture();
    writer.apply(plan);
    vi.spyOn(defs, 'removeProperty').mockReturnValueOnce('');
    const set = vi.spyOn(text, 'setProperty');
    expect(writer.restore()).toEqual({ restored: 2, conflicts: 0, pending: 2 });
    expect(writer.restore()).toEqual(clean(2));
    expect(set).toHaveBeenCalledTimes(1);
    expect(snapshot()).toEqual(before);
  });

  it('yields edited targets and priority changes, preserves source edits and blocks reuse', () => {
    const { defs, text, card, plan, writer, before } = fixture();
    writer.apply(plan);
    defs.setProperty('--ink', 'pink');
    defs.setProperty('--nocturne-foreground--ink', 'blue');
    text.setProperty('color', text.color, '');
    const edited = text.cssText;
    expect(writer.restore()).toEqual({ restored: 2, conflicts: 2, pending: 0 });
    expect(defs.getPropertyValue('--ink')).toBe('pink');
    expect(defs.getPropertyValue('--nocturne-foreground--ink')).toBe('blue');
    expect(text.cssText).toBe(edited);
    expect(card.cssText).toBe(before[2]);
    expect(writer.restore()).toEqual(clean(0));
    expect(writer.apply(plan).status).toBe('blocked');
  });

  it('does not write to a detached rule on removal', () => {
    const { card, plan, writer } = fixture();
    writer.apply(plan);
    Object.defineProperty(card, 'parentRule', { value: { parentStyleSheet: null } });
    const set = vi.spyOn(card, 'setProperty');
    expect(writer.restore()).toEqual({ restored: 3, conflicts: 1, pending: 0 });
    expect(set).not.toHaveBeenCalled();
  });

  it('rejects mixed border families before writing and after activation', () => {
    const s = block('--line: #ccc; border-left-color: var(--line)');
    const plan = planVariables([s], GRAPHITE_THEME, new Set());
    const writer = createVariableWriter();
    s.setProperty('border-inline-start-color', 'red');
    expect(writer.apply(plan).status).toBe('stale');
    s.removeProperty('border-inline-start-color');
    expect(writer.apply(plan).status).toBe('applied');
    s.setProperty('border-inline-start-color', 'red');
    expect(writer.restore()).toEqual({ restored: 1, conflicts: 1, pending: 0 });
    expect(s.getPropertyValue('border-inline-start-color')).toBe('red');
  });

  it('rolls back before propagating unexpected errors', () => {
    const { card, plan, writer, snapshot, before } = fixture();
    vi.spyOn(card, 'setProperty').mockImplementationOnce(() => { throw new Error('unexpected'); });
    expect(() => writer.apply(plan)).toThrow('unexpected');
    expect(snapshot()).toEqual(before);
  });
});
