import type { ColorRole, ColorTheme } from '../color';
import { parseColor } from '../color/parse';
import { transformColor } from '../color/transform';
import { classifyProperty, hasMixedBorders } from './classify';
import { createBatchLiteralPlanner, type DeclarationChange, type DeclarationSource } from './plan';
import { classifyVariable } from './variables';

interface Site<S extends DeclarationSource> {
  readonly style: S;
  readonly property: string;
  readonly value: string;
}

interface Source<S extends DeclarationSource> extends Site<S> {
  readonly priority: string;
}

export interface VariableChange<S extends DeclarationSource = DeclarationSource> extends Source<S> {
  readonly role: ColorRole;
  /** New custom property for a definition, original property for a consumer. */
  readonly target: string;
  readonly replacement: string;
}

export interface VariablePlan<S extends DeclarationSource = DeclarationSource> {
  readonly definitions: readonly VariableChange<S>[];
  readonly consumers: readonly VariableChange<S>[];
  readonly collision: boolean;
}

interface Consumer<S extends DeclarationSource> {
  source: Source<S>;
  role: ColorRole;
  names: readonly string[];
  prefix: string;
}

const NAMESPACE = '--nocturne-';
const MAX_FALLBACK_NAMES = 16;
const MAX_ALIAS_DEPTH = 32;
const variant = (name: string, role: ColorRole) => `${NAMESPACE}${role}${name}`;

function chain(names: readonly string[], role?: ColorRole) {
  return names.reduceRight((fallback, name) => {
    const original = `var(${name}${fallback ? `,${fallback}` : ''})`;
    return role ? `var(${variant(name, role)},${original})` : original;
  }, '');
}

// Only whole-value references and nested var() alternatives. A flat list of
// all references cannot tell us how to rebuild a general fallback expression.
function references(property: string, value: string) {
  const use = classifyVariable(property, value);
  if (!use || use.form === 'compound' || use.names.length > MAX_FALLBACK_NAMES) return null;
  if (use.form === 'fallback' && value.replace(/[\t\n\f\r ]/g, '') !== chain(use.names)) return null;
  return use.names;
}

function transformDefinition(value: string, role: ColorRole, theme: ColorTheme) {
  // A reset may be the winning definition in a narrower scope.
  if (/^(initial|inherit|unset)$/i.test(value.trim())) return value;
  const parsed = parseColor(value);
  if (!parsed.ok) return null;
  const c = parsed.color;
  if (c.a === 0) return value;
  const { r, g, b, a } = transformColor(c, role, theme);
  if (r === c.r && g === c.g && b === c.b) return value;
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

function collect<S extends DeclarationSource>(
  styles: Iterable<S>,
  onLonghand?: (style: S, property: string, role: ColorRole, value: string) => void,
) {
  const definitions = new Map<string, Site<S>[]>();
  const consumers: Consumer<S>[] = [];
  let collision = false;
  for (const style of new Set(styles)) {
    let mixed: boolean | undefined;
    // Minimal DeclarationSource adapters may expose only shorthand getters.
    // Check for the CSSOM surface without serializing the declaration block.
    let background = !('cssText' in style);
    let border = background;
    function inspect(property: string, role: ColorRole | null, value: string) {
      // Reserve the whole namespace, including references in unsupported uses.
      if (property.startsWith(NAMESPACE) || value.includes(NAMESPACE)) {
        collision = true;
        return;
      }
      if (property.startsWith('--')) {
        const sites = definitions.get(property) ?? [];
        sites.push({ style, property, value });
        definitions.set(property, sites);
      } else if (role && value) {
        // Do not infer a color argument from arbitrary border components.
        const prefix = property === 'border' ? /^\d+(?:\.\d+)?px solid /.exec(value)?.[0] : '';
        if (prefix === undefined) return;
        const names = references(property, value.slice(prefix.length));
        if (!names) return;
        if (role === 'border') {
          mixed ??= hasMixedBorders(style);
          if (mixed) return;
        }
        const source = { style, property, value, priority: style.getPropertyPriority(property) };
        consumers.push({ source, role, names, prefix });
      }
    }
    const count = style.length;
    for (let i = 0; i < count; i++) {
      const property = style.item(i);
      const role = classifyProperty(property);
      // A namespace collision vetoes variables, not the independent literal plan.
      if (collision && !role) continue;
      const value = style.getPropertyValue(property);
      if (role) onLonghand?.(style, property, role, value);
      if (collision) continue;
      if (role === 'background' || property === 'background') background = true;
      if (role === 'border' || property === 'border' || property === 'border-color') border = true;
      inspect(property, role, value);
      if (collision && !onLonghand) return null;
    }
    // A complete CSSOM shorthand requires its longhands to be present, but
    // Firefox can serialize them as empty strings pending var() substitution.
    if (!collision && background) inspect('background', 'background', style.getPropertyValue('background'));
    if (!collision && border) {
      inspect('border-color', 'border', style.getPropertyValue('border-color'));
      inspect('border', 'border', style.getPropertyValue('border'));
    }
    if (collision && !onLonghand) return null;
  }
  return collision ? null : { definitions, consumers };
}

/** One readable cascade scope. No writes, computed styles or guessed cascade winners. */
export function planVariables<S extends DeclarationSource>(
  styles: Iterable<S>,
  theme: ColorTheme,
  excludedNames: ReadonlySet<string>,
): VariablePlan<S> {
  return resolve(collect(styles), theme, excludedNames);
}

/** Collect literal changes and variable dependencies in one read-only scope scan. */
export function planScope<S extends DeclarationSource>(
  styles: Iterable<S>,
  theme: ColorTheme,
  excludedNames: ReadonlySet<string>,
) {
  const literal = createBatchLiteralPlanner(theme);
  const literals = new Map<S, DeclarationChange[]>();
  const graph = collect(styles, (style, property, role, value) => {
    const change = literal(style, property, role, value);
    if (!change) return;
    const changes = literals.get(style);
    if (changes) changes.push(change);
    else literals.set(style, [change]);
  });
  return { literals, variables: resolve(graph, theme, excludedNames) };
}

function resolve<S extends DeclarationSource>(
  graph: ReturnType<typeof collect<S>>,
  theme: ColorTheme,
  excludedNames: ReadonlySet<string>,
): VariablePlan<S> {
  const definitions: VariableChange<S>[] = [];
  const consumers: VariableChange<S>[] = [];
  if (!graph || [...excludedNames].some(name => name.startsWith(NAMESPACE))) {
    return { definitions, consumers, collision: true };
  }

  const sites = graph.definitions;
  const emitted = new Map<string, boolean>();
  for (const { source, role, names, prefix } of graph.consumers) {
    // Stage the entire reachable graph: one unsafe override vetoes this consumer
    // without leaving orphan variants or masking the override with an ancestor.
    const pending = new Map<string, boolean>();
    const changes: VariableChange<S>[] = [];
    const visiting = new Set<string>();

    // null = unsafe, false = valid but unchanged, true = at least one change.
    function visit(refs: readonly string[]): boolean | null {
      let changed = false;
      for (const name of refs) {
        const target = variant(name, role);
        const known = emitted.get(target) ?? pending.get(target);
        if (known !== undefined) {
          changed ||= known;
          continue;
        }
        const group = sites.get(name);
        if (!group || excludedNames.has(name) || visiting.has(name) || visiting.size >= MAX_ALIAS_DEPTH) {
          return null;
        }
        visiting.add(name);
        let modified = false;
        for (const site of group) {
          const aliases = references(site.property, site.value);
          let replacement: string;
          if (aliases) {
            const nested = visit(aliases);
            if (nested === null) return null;
            modified ||= nested;
            replacement = chain(aliases, role);
          } else {
            const literal = transformDefinition(site.value, role, theme);
            if (literal === null) return null;
            modified ||= literal !== site.value;
            replacement = literal;
          }
          // Definition-only sheets may contain thousands of unused tokens.
          const priority = site.style.getPropertyPriority(site.property);
          changes.push({ ...site, priority, role, target, replacement });
        }
        visiting.delete(name);
        pending.set(target, modified);
        changed ||= modified;
      }
      return changed;
    }
    if (!visit(names)) continue;
    for (const [target, modified] of pending) emitted.set(target, modified);
    for (const change of changes) definitions.push(change);
    consumers.push({ ...source, role, target: source.property, replacement: prefix + chain(names, role) });
  }
  return { definitions, consumers, collision: false };
}
