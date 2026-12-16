import { afterEach, describe, expect, it } from 'vitest';
import { observeStylesheets, type SheetEntry } from './inventory';

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  document.head.replaceChildren();
  document.body.replaceChildren();
});

function start() {
  const snapshots: SheetEntry[][] = [];
  stop = observeStylesheets(document, entries => snapshots.push(entries), 'own-theme');
  return snapshots;
}

function style(id: string) {
  const element = document.createElement('style');
  element.id = id;
  element.textContent = '.card { color: red }';
  return element;
}

async function frame() {
  // Deliver mutation records before flushing the observer's scheduled frame.
  await new Promise(resolve => setTimeout(resolve, 0));
  await new Promise(requestAnimationFrame);
}

describe('document stylesheet inventory', () => {
  it('excludes the theme, discovers subtrees, and follows moves and removals', async () => {
    const first = style('first');
    document.head.append(style('own-theme'), first);
    const snapshots = start();
    await frame();
    expect(snapshots.at(-1)?.map(row => row.owner.id)).toEqual(['first']);

    const group = document.createElement('div');
    const second = style('second');
    group.append(second);
    document.body.append(group);
    await frame();
    expect(snapshots.at(-1)?.map(row => row.owner.id)).toEqual(['first', 'second']);
    document.head.prepend(second);
    await frame();
    expect(snapshots.at(-1)?.map(row => row.owner.id)).toEqual(['second', 'first']);
    first.remove();
    await frame();
    expect(snapshots.at(-1)?.map(row => row.owner.id)).toEqual(['second']);
  });

  it('reinspects edited styles without rereading unrelated rules', async () => {
    const edited = style('edited');
    const unchanged = style('unchanged');
    document.head.append(edited, unchanged);
    const snapshots = start();
    await frame();
    const original = snapshots.at(-1)![1]!.rules;
    edited.textContent = '.a {color:red} .b {color:blue}';
    await frame();
    expect(snapshots.at(-1)![0]!.rules?.styles).toBe(2);
    expect(snapshots.at(-1)![1]!.rules).toBe(original);
    document.body.append(document.createElement('p'));
    await frame();
    expect(snapshots).toHaveLength(2);
  });

  it('tracks external readiness, failure, retry and changes of rel', async () => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    // Avoid happy-dom fetching the link; drive the CSSOM and resource events below.
    link.href = 'http://[';
    let sheet: CSSStyleSheet | null = null;
    Object.defineProperty(link, 'sheet', { get: () => sheet });
    document.head.append(link);
    const snapshots = start();
    const status = () => snapshots.at(-1)?.[0]?.status;
    await frame();
    expect(status()).toBe('pending');
    sheet = new CSSStyleSheet();
    link.dispatchEvent(new Event('error'));
    await frame();
    expect(status()).toBe('failed');
    link.dispatchEvent(new Event('load'));
    await frame();
    expect(status()).toBe('readable');
    link.rel = 'icon';
    await frame();
    expect(snapshots.at(-1)).toEqual([]);
  });

  it('cancels queued work and disconnects on cleanup', async () => {
    const snapshots = start();
    stop!();
    const element = style('late');
    document.head.append(element);
    element.dispatchEvent(new Event('load'));
    await frame();
    expect(snapshots).toEqual([]);
  });
});
