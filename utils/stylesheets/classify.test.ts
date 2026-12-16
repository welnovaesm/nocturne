import { describe, expect, it } from 'vitest';
import { classifyProperty } from './classify';

describe('classifyProperty', () => {
  it('separates foreground and background colors', () => {
    expect(classifyProperty('color')).toBe('foreground');
    expect(classifyProperty('background-color')).toBe('background');
  });

  it.each(['top', 'right', 'bottom', 'left', 'block-start', 'block-end', 'inline-start', 'inline-end'])(
    'recognizes border-%s-color', side => {
      expect(classifyProperty(`border-${side}-color`)).toBe('border');
    },
  );

  it('does not guess roles for shorthands or lists', () => {
    for (const name of ['background', 'border', 'border-color', 'border-inline-color', 'border-block-color',
      'border-top', 'background-image', 'box-shadow', 'text-shadow', 'scrollbar-color']) {
      expect(classifyProperty(name), name).toBeNull();
    }
  });

  it('defers interaction cues, decorations, native controls and SVG', () => {
    for (const name of ['outline-color', 'text-decoration-color', 'caret-color', 'accent-color',
      'column-rule-color', 'fill', 'stroke', 'stop-color', 'flood-color']) {
      expect(classifyProperty(name), name).toBeNull();
    }
  });

  it('requires exact CSSOM names rather than matching arbitrary suffixes', () => {
    for (const name of ['--color', '--Background-Color', '--border-top-color', 'backgroundColor',
      'COLOR', 'color ', 'border-start-color', 'border-image-color', 'display', 'constructor', '']) {
      expect(classifyProperty(name), name).toBeNull();
    }
  });
});
