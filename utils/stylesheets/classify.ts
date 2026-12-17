import type { ColorRole } from '../color/engine.types';

// Firefox can reorder physical and logical border declarations on setProperty(),
// changing the winner even after restoring the original value.
export function hasMixedBorders(style: Pick<CSSStyleDeclaration, 'length' | 'item'>): boolean {
  let physical = false;
  let logical = false;
  const count = style.length;
  for (let i = 0; i < count; i++) {
    const name = style.item(i);
    if (classifyProperty(name) !== 'border') continue;
    if (name.startsWith('border-block-') || name.startsWith('border-inline-')) logical = true;
    else physical = true;
    if (physical && logical) return true;
  }
  return false;
}

/**
 * Classify a canonical CSSOM property name, not its value. Even a known role
 * may contain var(), currentColor or a CSS-wide keyword rather than a literal.
 * Leave compound values, custom properties and context-sensitive cues alone.
 */
export function classifyProperty(name: string): ColorRole | null {
  switch (name) {
    case 'color':
      return 'foreground';
    case 'background-color':
      return 'background';
    case 'border-top-color':
    case 'border-right-color':
    case 'border-bottom-color':
    case 'border-left-color':
    case 'border-block-start-color':
    case 'border-block-end-color':
    case 'border-inline-start-color':
    case 'border-inline-end-color':
      return 'border';
    default:
      return null;
  }
}
