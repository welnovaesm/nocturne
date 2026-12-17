import { afterEach, describe, expect, it, vi } from 'vitest';
import { GRAPHITE_THEME } from '../color';
import { observeThemeScope, type ScopeStatus } from './lifecycle';

let stop: ReturnType<typeof observeThemeScope> | undefined;
afterEach(() => {
  vi.restoreAllMocks();
  stop?.();
  stop = undefined;
  document.head.replaceChildren();
  document.body.replaceChildren();
});

function style(css: string) {
  const owner = document.createElement('style');
  owner.textContent = css;
  document.head.append(owner);
  return owner;
}

function block(owner: HTMLStyleElement, index = 0) {
  return (owner.sheet!.cssRules[index] as CSSStyleRule).style;
}

function start(excluded = new Set<string>()) {
  const reports: ScopeStatus[] = [];
  stop = observeThemeScope(document, GRAPHITE_THEME, excluded, status => reports.push(status));
  return reports;
}

async function frame() {
  await new Promise(resolve => setTimeout(resolve, 0));
  await new Promise(requestAnimationFrame);
}

const paper = '--nocturne-background--paper';
const fixture = ':root { --paper: white } .card { color: black; background-color: var(--paper) }';
const denied = () => { throw new DOMException('read only', 'NoModificationAllowedError'); };

describe('observeThemeScope', () => {
  it('rebuilds existing consumers when another sheet supplies a missing name, then restores originals', async () => {
    const card = block(style('.card { background-color: var(--paper); color: black }'));
    const original = card.cssText;
    const reports = start();
    await frame();
    expect(card.color).not.toBe('black');
    expect(card.backgroundColor).toBe('var(--paper)');
    const defs = block(style(':root { --paper: white }'));
    style('.other { color: navy }');
    await frame();
    expect(card.backgroundColor).toContain(paper);
    expect(defs.getPropertyValue(paper)).not.toBe('');
    document.body.append(document.createElement('p'));
    await frame();
    expect(reports).toEqual(['active', 'active']);
    expect(stop!()).toBe('stopped');
    expect(stop!()).toBe('stopped');
    expect(card.cssText).toBe(original);
    expect(defs.getPropertyValue(paper)).toBe('');
  });

  it('retires on a pending link, respects failure despite a sheet, and recovers on load', async () => {
    const card = block(style(fixture), 1);
    const original = card.cssText;
    const reports = start();
    await frame();
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'http://[';
    let sheet: CSSStyleSheet | null = null;
    Object.defineProperty(link, 'sheet', { get: () => sheet });
    document.head.append(link);
    await frame();
    expect(card.cssText).toBe(original);
    sheet = new CSSStyleSheet();
    link.dispatchEvent(new Event('error'));
    await frame();
    expect(card.cssText).toBe(original);
    link.dispatchEvent(new Event('load'));
    await frame();
    expect(reports).toEqual(['active', 'waiting', 'incomplete', 'active']);
    expect(card.backgroundColor).toContain(paper);
    expect(stop!()).toBe('stopped');
    link.dispatchEvent(new Event('load'));
    await frame();
    expect(reports).toHaveLength(4);
    expect(card.cssText).toBe(original);
  });

  it('waits for imports and declines an inaccessible import instead of theming readable siblings', async () => {
    const owner = style('.a { color: black }');
    const card = block(owner);
    const imported = { type: CSSRule.IMPORT_RULE, styleSheet: null as CSSStyleSheet | null };
    const sheet = { cssRules: [imported, owner.sheet!.cssRules[0]] };
    Object.defineProperty(owner, 'sheet', { value: sheet });
    const reports = start();
    await frame();
    expect(reports).toEqual(['waiting']);
    expect(card.color).toBe('black');
    imported.styleSheet = Object.defineProperty(new CSSStyleSheet(), 'cssRules', {
      get() { throw new DOMException('blocked', 'SecurityError'); },
    });
    owner.dispatchEvent(new Event('load'));
    await frame();
    expect(reports.at(-1)).toBe('incomplete');
    expect(card.color).toBe('black');
    imported.styleSheet = new CSSStyleSheet();
    owner.dispatchEvent(new Event('load'));
    await frame();
    expect(reports.at(-1)).toBe('active');
    expect(card.color).not.toBe('black');
  });

  it('uses actual sheet state rather than a disabled attribute on a style owner', async () => {
    const owner = style(fixture);
    owner.setAttribute('disabled', '');
    owner.sheet!.disabled = false;
    const reports = start();
    await frame();
    expect(block(owner, 1).backgroundColor).toContain(paper);
    owner.sheet!.disabled = true;
    style('.trigger { padding: 1px }');
    await frame();
    expect(block(owner, 1).backgroundColor).toBe('var(--paper)');
    expect(reports).toEqual(['active', 'active']);
  });

  it('honors supplied exclusions and rejects a namespace collision before any literal writes', async () => {
    const card = block(style(fixture), 1);
    const original = card.cssText;
    const reports = start(new Set(['--paper']));
    await frame();
    expect(card.backgroundColor).toBe('var(--paper)');
    expect(card.color).not.toBe('black');
    const collision = style(':root { --nocturne-background--paper: purple }');
    await frame();
    expect(card.cssText).toBe(original);
    collision.remove();
    await frame();
    expect(reports).toEqual(['active', 'collision', 'active']);
  });

  it('keeps mixed borders untouched without suppressing safe literal changes', async () => {
    const card = block(style('.card { color: black; border-left-color: red; border-inline-start-color: blue }'));
    const original = card.cssText;
    const reports = start();
    await frame();
    expect(reports).toEqual(['active']);
    expect(card.color).not.toBe('black');
    expect(card.getPropertyValue('border-left-color')).toBe('red');
    expect(card.getPropertyValue('border-inline-start-color')).toBe('blue');
    expect(stop!()).toBe('stopped');
    expect(card.cssText).toBe(original);
  });

  it('does not activate over a known adopted sheet', async () => {
    const card = block(style(fixture), 1);
    const previous = document.adoptedStyleSheets;
    try {
      document.adoptedStyleSheets = [new CSSStyleSheet()];
      const reports = start();
      await frame();
      expect(reports).toEqual(['incomplete']);
      expect(card.color).toBe('black');
    } finally {
      document.adoptedStyleSheets = previous;
    }
  });

  it('unwinds literal writes on variable rejection and tries again only on a later report', async () => {
    const owner = style(fixture);
    const card = block(owner, 1);
    const original = card.cssText;
    vi.spyOn(block(owner), 'setProperty').mockImplementationOnce(denied);
    const reports = start();
    await frame();
    await frame();
    expect(reports).toEqual(['failed']);
    expect(card.cssText).toBe(original);
    style('.trigger { padding: 1px }');
    await frame();
    expect(reports).toEqual(['failed', 'active']);
  });

  it('rolls back earlier literals if a later write fails', async () => {
    const first = block(style('.first {color: black}'));
    const second = block(style('.second {background-color: white}'));
    vi.spyOn(second, 'setProperty').mockImplementationOnce(denied);
    const reports = start();
    await frame();
    expect(reports).toEqual(['failed']);
    expect(first.color).toBe('black');
    expect(second.backgroundColor).toBe('white');
  });

  it('keeps the scope quarantined after a conflict alongside retryable cleanup', async () => {
    const owner = style(fixture);
    const defs = block(owner), card = block(owner, 1);
    const reports = start();
    await frame();
    card.setProperty('color', 'red');
    vi.spyOn(defs, 'removeProperty').mockImplementationOnce(denied);
    const added = block(style('.new { color: navy }'));
    await frame();
    expect(reports.at(-1)).toBe('cleanup-pending');
    expect(added.color).toBe('navy');
    style('.trigger { color: black }');
    await frame();
    expect(reports.at(-1)).toBe('conflict');
    expect(card.color).toBe('red');
    expect(defs.getPropertyValue(paper)).toBe('');
    style('.later { color: black }');
    await frame();
    expect(reports).toEqual(['active', 'cleanup-pending', 'conflict']);
    expect(stop!()).toBe('conflict');
  });

  it('preserves an edited redirect and blocks further activation', async () => {
    const card = block(style(fixture), 1);
    const reports = start();
    await frame();
    card.setProperty('background-color', 'pink');
    const added = block(style('.new {color: black}'));
    await frame();
    expect(reports).toEqual(['active', 'conflict']);
    expect(added.color).toBe('black');
    expect(card.backgroundColor).toBe('pink');
    expect(stop!()).toBe('conflict');
  });

  it('can stop before initial discovery flushes', async () => {
    const card = block(style(fixture), 1);
    const reports = start();
    expect(stop!()).toBe('stopped');
    await frame();
    expect(reports).toEqual([]);
    expect(card.color).toBe('black');
  });

  it('cancels queued work and lets stop retry failed cleanup without reactivation', async () => {
    const owner = style(fixture);
    const reports = start();
    await frame();
    vi.spyOn(block(owner), 'removeProperty').mockImplementationOnce(denied);
    style('.late { color: black }');
    expect(stop!()).toBe('cleanup-pending');
    expect(stop!()).toBe('stopped');
    await frame();
    expect(reports).toEqual(['active']);
    expect(block(owner).getPropertyValue(paper)).toBe('');
  });
});
