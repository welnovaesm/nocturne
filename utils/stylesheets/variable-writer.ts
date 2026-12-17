import { hasMixedBorders } from './classify';
import type { VariableChange, VariablePlan } from './variable-plan';

type Change = VariableChange<CSSStyleDeclaration>;

interface Owned {
  change: Change;
  written: string;
  priority: string;
}

function detached(style: CSSStyleDeclaration) {
  const rule = style.parentRule;
  if (!rule) return false;
  const sheet = rule.parentStyleSheet;
  return !sheet || sheet.ownerNode?.isConnected === false;
}

// Empty custom properties can be present even if getPropertyValue returns ''.
function present(style: CSSStyleDeclaration, name: string) {
  const count = style.length;
  for (let i = 0; i < count; i++) {
    if (style.item(i) === name) return true;
  }
  return false;
}

function matches(style: CSSStyleDeclaration, name: string, value: string, priority: string) {
  return style.getPropertyValue(name) === value && style.getPropertyPriority(name) === priority;
}

function currentSource({ style, property, value, priority, target, role }: Change) {
  if (detached(style) || !matches(style, property, value, priority)) return false;
  return target !== property || role !== 'border' || !hasMixedBorders(style);
}

function preflight(changes: readonly Change[]) {
  // Group only planned names, not every property in potentially large blocks.
  const targets = new Map<CSSStyleDeclaration, Set<string>>();
  for (const change of changes) {
    if (!currentSource(change)) return false;
    const { style, property, target } = change;
    if (target === property) continue;
    if (style.length === 1) {
      if (style.item(0) === target) return false;
      continue;
    }
    let names = targets.get(style);
    if (!names) {
      names = new Set();
      targets.set(style, names);
    }
    names.add(target);
  }
  for (const [style, names] of targets) {
    const count = style.length;
    for (let i = 0; i < count; i++) {
      if (names.has(style.item(i))) return false;
    }
  }
  return true;
}

function current(change: Change) {
  // Never reuse preflight membership across writes, even if length is unchanged.
  const { style, property, target } = change;
  return currentSource(change) && (target === property || !present(style, target));
}

/** One writer per cascade scope. Apply only complete, fresh planVariables results. */
export function createVariableWriter() {
  const owned: Owned[] = [];
  let blocked = false;

  function restore() {
    let restored = 0;
    let conflicts = 0;
    // Stop at the first retryable failure: remaining consumers may still need
    // the definitions earlier in the log. Never restore a whole declaration block.
    while (owned.length) {
      const { change, written, priority } = owned[owned.length - 1]!;
      const { style, property, target, role } = change;
      const generated = target !== property;
      try {
        if (
          detached(style) || !matches(style, target, written, priority) ||
          (!generated && role === 'border' && hasMixedBorders(style))
        ) {
          // A partially overwritten shorthand may retain a hidden reference.
          blocked = true;
          conflicts++;
          owned.pop();
          continue;
        }
        if (generated) {
          style.removeProperty(target);
          if (present(style, target)) break;
        } else {
          style.setProperty(target, change.value, change.priority);
          if (!matches(style, target, change.value, change.priority)) break;
        }
        restored++;
        owned.pop();
      } catch (error) {
        if (!(error instanceof DOMException)) throw error;
        break;
      }
    }
    return { restored, conflicts, pending: owned.length };
  }

  function apply(plan: VariablePlan<CSSStyleDeclaration>) {
    let writes = 0;
    const result = (status: 'empty' | 'busy' | 'blocked' | 'stale' | 'applied' | 'failed', rollback = false) =>
      ({ status, writes, rollback: rollback ? restore() : null });
    if (owned.length) return result('busy');
    if (blocked || plan.collision) return result('blocked');
    if (!plan.definitions.length && !plan.consumers.length) return result('empty');
    if (!plan.definitions.length || !plan.consumers.length) return result('stale');

    try {
      const changes = [...plan.definitions, ...plan.consumers];
      if (!preflight(changes)) return result('stale');
      for (const change of changes) {
        if (!current(change)) return result('stale', true);
        const { style, target, property, replacement, priority } = change;
        style.setProperty(target, replacement, priority);
        // Record before readback so a read error can still trigger cleanup.
        const entry = { change, written: replacement, priority };
        owned.push(entry);
        entry.written = style.getPropertyValue(target);
        entry.priority = style.getPropertyPriority(target);
        const ignored = target !== property
          ? !entry.written
          : entry.written === change.value && entry.priority === priority;
        if (ignored) {
          owned.pop(); // CSSOM silently ignored the write.
          return result('failed', true);
        }
        writes++;
        if (entry.priority !== priority) return result('failed', true);
      }
      return result('applied');
    } catch (error) {
      if (error instanceof DOMException) return result('failed', true);
      restore();
      throw error;
    }
  }

  return { apply, restore };
}
