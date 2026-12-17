import { tokenize, tokenTypes as T } from 'css-tree/tokenizer';
import type { ColorRole } from '../color/engine.types';
import { classifyProperty } from './classify';

type VariableUse = {
  /** Form of the entire value, not of each nested reference. */
  readonly form: 'single' | 'fallback' | 'compound';
  /** In source order, including repeated names and unselected fallback branches. */
  readonly names: readonly string[];
} & (
  | { readonly kind: 'longhand'; readonly role: ColorRole }
  | { readonly kind: 'shorthand'; readonly family: 'background' | 'border' }
  | { readonly kind: 'dependency' | 'unsupported' }
);

const borderShorthand = /^border(?:-(?:top|right|bottom|left|(?:block|inline)(?:-start|-end)?))?(?:-color)?$/;

function context(property: string) {
  const role = classifyProperty(property);
  if (role) return { kind: 'longhand', role } as const;
  if (property.startsWith('--')) return { kind: 'dependency' } as const;
  if (property === 'background') return { kind: 'shorthand', family: 'background' } as const;
  if (borderShorthand.test(property)) return { kind: 'shorthand', family: 'border' } as const;
  return { kind: 'unsupported' } as const;
}

/** Inspect one canonical CSSOM property/value pair. Never resolve or substitute names. */
export function classifyVariable(property: string, value: string): VariableUse | null {
  // Leave escaped spellings alone rather than comparing raw and decoded identifiers.
  if (!/var\(/i.test(value) || value.includes('\\')) return null;

  const tokens: { type: number; start: number; end: number }[] = [];
  tokenize(value, (type, start, end) => {
    if (type !== T.WhiteSpace && type !== T.Comment) tokens.push({ type, start, end });
  });

  const names: string[] = [];
  const closers: number[] = [];
  let form: VariableUse['form'] = 'compound';
  for (const [index, token] of tokens.entries()) {
    const { type, start, end } = token;
    if (type === T.BadString || type === T.BadUrl) return null;
    if (type === T.Function && value.slice(start, end).toLowerCase() === 'var(') {
      const argument = tokens[index + 1];
      const separator = tokens[index + 2]?.type;
      if (argument?.type !== T.Ident || (separator !== T.Comma && separator !== T.RightParenthesis)) {
        return null;
      }
      const name = value.slice(argument.start, argument.end);
      if (!name.startsWith('--') || name.length === 2) return null;
      names.push(name);
      if (index === 0) form = separator === T.Comma ? 'fallback' : 'single';
    }

    if (type === T.Function || type === T.LeftParenthesis) closers.push(T.RightParenthesis);
    else if (type === T.LeftSquareBracket) closers.push(T.RightSquareBracket);
    else if (type === T.LeftCurlyBracket) closers.push(T.RightCurlyBracket);
    else if (type === T.RightParenthesis || type === T.RightSquareBracket || type === T.RightCurlyBracket) {
      if (closers.pop() !== type) return null;
      // A leading var() followed by more tokens is not a whole-value reference.
      if (closers.length === 0 && index < tokens.length - 1) form = 'compound';
    }
  }
  if (closers.length || !names.length) return null;
  return { ...context(property), form, names };
}
