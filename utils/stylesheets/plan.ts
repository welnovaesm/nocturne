import type { ColorRole, ColorTheme, Rgba } from '../color';
import { parseColor } from '../color/parse';
import { transformColor } from '../color/transform';
import { classifyProperty } from './classify';

type DeclarationSource = Pick<CSSStyleDeclaration,
  'length' | 'item' | 'getPropertyValue' | 'getPropertyPriority'
>;

export interface DeclarationChange {
  readonly property: string;
  readonly role: ColorRole;
  /** CSSOM serialization, which may differ from the authored syntax. */
  readonly value: string;
  readonly priority: string;
  readonly original: Rgba;
  readonly transformed: Rgba;
}

/** Plan one declaration block without changing it or assuming a backdrop. */
export function planDeclarations(style: DeclarationSource, theme: ColorTheme): DeclarationChange[] {
  const changes: DeclarationChange[] = [];
  const count = style.length;
  for (let i = 0; i < count; i++) {
    const property = style.item(i);
    const role = classifyProperty(property);
    if (!role) continue;

    const value = style.getPropertyValue(property);
    // A shorthand awaiting variable substitution can expose an empty longhand.
    if (!value) continue;
    const parsed = parseColor(value);
    if (!parsed.ok || parsed.color.a === 0) continue;

    const original = parsed.color;
    const transformed = transformColor(original, role, theme);
    if (original.r === transformed.r && original.g === transformed.g && original.b === transformed.b) {
      continue;
    }
    changes.push({
      property,
      role,
      value,
      priority: style.getPropertyPriority(property),
      original,
      transformed,
    });
  }
  return changes;
}
