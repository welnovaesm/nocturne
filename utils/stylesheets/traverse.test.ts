import { describe, expect, it } from 'vitest';
import { inspectStylesheet, traverseStylesheet } from './traverse';

// Small CSSOM doubles let us model origin checks and cycles without fetching CSS.
function sheet(...rules: object[]) {
  return { cssRules: rules } as unknown as CSSStyleSheet;
}

const style = { type: CSSRule.STYLE_RULE, style: { length: 0 } };
const imported = (styleSheet: CSSStyleSheet | null) => ({ type: CSSRule.IMPORT_RULE, styleSheet });
const blocked = Object.defineProperty(sheet(), 'cssRules', {
  get() { throw new DOMException('Blocked', 'SecurityError'); },
});

describe('stylesheet traversal', () => {
  it('keeps grouping, nested declarations, imports and siblings in source order', () => {
    const nested = { ...style, cssRules: [style] };
    const media = { type: CSSRule.MEDIA_RULE, cssRules: [nested] };
    const supports = { type: CSSRule.SUPPORTS_RULE, cssRules: [style] };
    const link = imported(sheet(media));
    const root = sheet(link, supports, style);
    const seen: [CSSRule, number][] = [];
    traverseStylesheet(root, (rule, depth) => seen.push([rule, depth]));
    expect(seen).toEqual([
      [link, 0], [media, 1], [nested, 2], [style, 3], [supports, 0], [style, 1], [style, 0],
    ]);
    expect(inspectStylesheet(root)).toMatchObject({ total: 7, styles: 4, imports: 1, media: 1, supports: 1 });
  });

  it('counts property names across imports and nesting without reading values', () => {
    const rule = (...names: string[]) => ({
      type: CSSRule.STYLE_RULE,
      style: { length: names.length, item: (i: number) => names[i] },
    });
    const root = sheet(
      imported(sheet(rule('background-color', 'color', 'padding'))),
      { ...rule('color', '--Accent'), cssRules: [rule('border-inline-end-color', 'fill')] },
    );
    expect(inspectStylesheet(root).declarations).toEqual({
      total: 7, foreground: 2, background: 1, border: 1, custom: 1,
    });
  });

  it('distinguishes an inaccessible sheet from a readable empty one', () => {
    expect(inspectStylesheet(blocked).readable).toBe(false);
    expect(inspectStylesheet(sheet())).toMatchObject({ readable: true, total: 0 });
  });

  it('continues past blocked and unresolved imports', () => {
    expect(inspectStylesheet(sheet(imported(blocked), imported(null), style))).toMatchObject({
      readable: true, inaccessibleImports: 1, pendingImports: 1, styles: 1,
    });
  });

  it('guards cycles but preserves repeated import positions', () => {
    const link = imported(null);
    const child = sheet(link, style);
    link.styleSheet = child;
    expect(inspectStylesheet(sheet(imported(child), imported(child))).styles).toBe(2);
  });

  it('does not swallow unrelated read failures or visitor errors', () => {
    const broken = Object.defineProperty(sheet(), 'cssRules', { get() { throw new Error('read'); } });
    expect(() => inspectStylesheet(broken)).toThrow('read');
    expect(() => traverseStylesheet(sheet(style), () => {
      throw new DOMException('visitor', 'SecurityError');
    })).toThrow('visitor');
  });
});
