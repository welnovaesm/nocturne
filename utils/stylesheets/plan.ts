import type { ColorRole, ColorTheme, Rgba } from '../color';
import { parseColor } from '../color/parse';
import { createColorTheme } from '../color/theme';
import { transformColor } from '../color/transform';
import { classifyProperty } from './classify';

export type DeclarationSource = Pick<CSSStyleDeclaration,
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

const MAX_ENTRIES = 256;
const roleIndex = { foreground: 0, background: 1, border: 2 };

/** One short-lived planner per stylesheet pass. Drop it when the batch ends. */
export function createBatchPlanner(theme: ColorTheme) {
  const literal = createBatchLiteralPlanner(theme);
  return (style: DeclarationSource) => plan(style, literal);
}

/** For scope scans that already read a classified longhand's CSSOM value. */
export function createBatchLiteralPlanner(theme: ColorTheme) {
  return literalPlanner(createColorTheme(theme), new Map());
}

function cachedTransform(cache: Map<number, Rgba>, color: Rgba, role: ColorRole, theme: ColorTheme): Rgba {
  const { r, g, b, a } = color;
  // Pack only exact byte channels. Never round fractional inputs to obtain a hit.
  if (!Number.isInteger(r) || !Number.isInteger(g) || !Number.isInteger(b)) {
    return transformColor(color, role, theme);
  }
  const key = (roleIndex[role] << 24) | (r << 16) | (g << 8) | b;
  const hit = cache.get(key);
  // Base RGB is alpha-independent. Each plan owns its result, including on misses.
  if (hit) return { r: hit.r, g: hit.g, b: hit.b, a };
  const result = transformColor(color, role, theme);
  if (cache.size < MAX_ENTRIES) cache.set(key, { ...result });
  return result;
}

/** Plan one declaration block without changing it or assuming a backdrop. */
export function planDeclarations(style: DeclarationSource, theme: ColorTheme): DeclarationChange[] {
  return plan(style, literalPlanner(theme));
}

function plan(style: DeclarationSource, literal: ReturnType<typeof literalPlanner>): DeclarationChange[] {
  const changes: DeclarationChange[] = [];
  const count = style.length;
  for (let i = 0; i < count; i++) {
    const property = style.item(i);
    const role = classifyProperty(property);
    if (!role) continue;

    const change = literal(style, property, role, style.getPropertyValue(property));
    if (change) changes.push(change);
  }
  return changes;
}

function literalPlanner(theme: ColorTheme, cache?: Map<number, Rgba>) {
  return (style: DeclarationSource, property: string, role: ColorRole, value: string): DeclarationChange | null => {
    // A shorthand awaiting variable substitution can expose an empty longhand.
    if (!value) return null;
    const parsed = parseColor(value);
    if (!parsed.ok || parsed.color.a === 0) return null;

    const original = parsed.color;
    const transformed = cache
      ? cachedTransform(cache, original, role, theme)
      : transformColor(original, role, theme);
    if (original.r === transformed.r && original.g === transformed.g && original.b === transformed.b) {
      return null;
    }
    return {
      property,
      role,
      value,
      priority: style.getPropertyPriority(property),
      original,
      transformed,
    };
  };
}
