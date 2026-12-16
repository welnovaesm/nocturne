import { afterEach, describe, expect, it, vi } from 'vitest';
import { GRAPHITE_THEME } from '../color';
import { planDeclarations } from './plan';
import { createDeclarationWriter } from './writer';

function block(css = 'color: #000; background-color: #fff !important') {
  const style = document.createElement('div').style;
  style.cssText = css;
  return style;
}

const plan = (style: CSSStyleDeclaration) => planDeclarations(style, GRAPHITE_THEME);
const denied = () => { throw new DOMException('read only', 'NoModificationAllowedError'); };

afterEach(() => vi.restoreAllMocks());

describe('declaration writer', () => {
  it('applies once, retains priority, and restores once across multiple blocks', () => {
    const writer = createDeclarationWriter();
    const first = block();
    const second = block('color: #123');
    const before = [first.cssText, second.cssText];
    const changes = plan(first);
    expect(writer.apply(first, changes).applied).toBe(2);
    expect(first.cssText).not.toBe(before[0]);
    expect(first.getPropertyPriority('background-color')).toBe('important');
    expect(writer.apply(first, changes).skipped).toBe(2);
    expect(writer.apply(second, plan(second)).applied).toBe(1);
    expect(writer.restore()).toEqual({ restored: 3, conflicts: 0, failed: 0 });
    expect([first.cssText, second.cssText]).toEqual(before);
    expect(writer.restore()).toEqual({ restored: 0, conflicts: 0, failed: 0 });
    expect(writer.apply(first, changes).applied).toBe(2);
    expect(writer.restore().restored).toBe(2);
  });

  it('rejects stale values and priority-only changes before writing', () => {
    const writer = createDeclarationWriter();
    const style = block();
    const changes = plan(style);
    style.setProperty('color', 'tomato');
    style.setProperty('background-color', style.backgroundColor, '');
    const before = style.cssText;
    expect(writer.apply(style, changes).stale).toBe(2);
    expect(style.cssText).toBe(before);
    expect(writer.restore().restored).toBe(0);
  });

  it('yields changed or removed properties to the page and keeps unrelated edits', () => {
    const writer = createDeclarationWriter();
    const style = block('color: #000; background-color: #fff; border-top-color: #aaa');
    expect(writer.apply(style, plan(style)).applied).toBe(3);
    style.setProperty('color', 'tomato');
    style.setProperty('background-color', style.backgroundColor, 'important');
    style.removeProperty('border-top-color');
    style.setProperty('padding', '7px');
    const edited = style.cssText;
    expect(writer.restore()).toEqual({ restored: 0, conflicts: 3, failed: 0 });
    expect(style.cssText).toBe(edited);
    expect(writer.restore().conflicts).toBe(0);
  });

  it('skips mixed border families without dropping safe declarations', () => {
    const writer = createDeclarationWriter();
    const style = block('color: #000; border-left-color: #fff; border-inline-start-color: gold');
    const before = style.cssText;
    // Both white and gold are transformable, but neither border is safe to write.
    expect(writer.apply(style, plan(style))).toMatchObject({ applied: 1, skipped: 2 });
    expect(writer.restore().restored).toBe(1);
    expect(style.cssText).toBe(before);
  });

  it('avoids reordering a logical border introduced after activation', () => {
    const writer = createDeclarationWriter();
    const style = block('border-top-color: #fff');
    expect(writer.apply(style, plan(style)).applied).toBe(1);
    style.setProperty('border-block-start-color', 'gold');
    const edited = style.cssText;
    expect(writer.restore().conflicts).toBe(1);
    expect(style.cssText).toBe(edited);
  });

  it('uses browser readback for ownership, not the unrounded input string', () => {
    const writer = createDeclarationWriter();
    const style = block('color: rgba(17, 39, 46, 0.38)');
    const before = style.color;
    const changes = plan(style);
    const { r, g, b, a } = changes[0]!.transformed;
    const set = style.setProperty.bind(style);
    const write = vi.spyOn(style, 'setProperty').mockImplementationOnce((name, _value, priority) => {
      set(name, 'rgba(212, 220, 221, 0.38)', priority);
    });
    expect(writer.apply(style, changes).applied).toBe(1);
    expect(write).toHaveBeenCalledWith('color', `rgba(${r}, ${g}, ${b}, ${a})`, '');
    expect(writer.restore().restored).toBe(1);
    expect(style.color).toBe(before);
  });

  it('does not claim a silently ignored write', () => {
    const writer = createDeclarationWriter();
    const style = block('color: #000');
    vi.spyOn(style, 'setProperty').mockImplementationOnce(() => {});
    expect(writer.apply(style, plan(style)).skipped).toBe(1);
    expect(writer.restore().restored).toBe(0);
  });

  it('isolates write errors and retries only failed cleanup operations', () => {
    const writer = createDeclarationWriter();
    const style = block();
    const before = style.cssText;
    const write = vi.spyOn(style, 'setProperty').mockImplementationOnce(denied);
    expect(writer.apply(style, plan(style))).toMatchObject({ applied: 1, failed: 1 });
    const other = block('color: #123');
    writer.apply(other, plan(other));
    write.mockImplementationOnce(denied);
    expect(writer.restore()).toEqual({ restored: 1, conflicts: 0, failed: 1 });
    write.mockImplementationOnce(() => {});
    expect(writer.restore().failed).toBe(1);
    expect(writer.restore()).toEqual({ restored: 1, conflicts: 0, failed: 0 });
    expect(style.cssText).toBe(before);
  });

  it('supports an invalidation callback and leaves unrelated edits intact', () => {
    const writer = createDeclarationWriter();
    const controller = new AbortController();
    controller.signal.addEventListener('abort', writer.restore);
    const style = block('color: #000');
    const original = style.color;
    writer.apply(style, plan(style));
    style.setProperty('padding', '5px');
    controller.abort();
    expect(style.color).toBe(original);
    expect(style.padding).toBe('5px');
    expect(writer.restore().restored).toBe(0);
  });

  it('avoids writing detached rules even if their declarations are still readable', () => {
    const writer = createDeclarationWriter();
    const style = block('color: #000');
    const changes = plan(style);
    writer.apply(style, changes);
    Object.defineProperty(style, 'parentRule', { value: { parentStyleSheet: null } });
    const write = vi.spyOn(style, 'setProperty');
    expect(writer.restore().conflicts).toBe(1);
    expect(writer.apply(style, changes).stale).toBe(1);
    expect(write).not.toHaveBeenCalled();
  });

  it('does not target a replacement at the same rule index', () => {
    const writer = createDeclarationWriter();
    const sheet = new CSSStyleSheet();
    sheet.insertRule('.card { color: #000 }', 0);
    const original = (sheet.cssRules[0] as CSSStyleRule).style;
    writer.apply(original, plan(original));
    sheet.deleteRule(0);
    sheet.insertRule(`.card { color: ${original.color} }`, 0);
    const replacement = sheet.cssRules[0]!;
    const before = replacement.cssText;
    writer.restore();
    expect(replacement.cssText).toBe(before);
  });
});
