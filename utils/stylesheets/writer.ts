import { classifyProperty } from './classify';
import type { DeclarationChange } from './plan';

interface AppliedValue {
  original: string;
  priority: string;
  written: string;
  writtenPriority: string;
}

// Firefox can move a physical border after a logical one on setProperty(),
// changing the winner even if we subsequently restore the original value.
function hasMixedBorders(style: CSSStyleDeclaration): boolean {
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

// A deleted Firefox rule can still be readable, but writing it throws
// NS_ERROR_NOT_AVAILABLE rather than a DOMException.
function isDetached(style: CSSStyleDeclaration): boolean {
  const rule = style.parentRule;
  return !!rule && !rule.parentStyleSheet;
}

function matches(style: CSSStyleDeclaration, property: string, value: string, priority: string) {
  return style.getPropertyValue(property) === value && style.getPropertyPriority(property) === priority;
}

/** One activation. Keep the writer until cleanup; never find a replacement rule by index. */
export function createDeclarationWriter() {
  const owned = new Map<CSSStyleDeclaration, Map<string, AppliedValue>>();

  function apply(style: CSSStyleDeclaration, changes: readonly DeclarationChange[]) {
    const result = { applied: 0, skipped: 0, stale: 0, failed: 0 };
    if (!changes.length) return result;
    if (isDetached(style)) {
      result.stale = changes.length;
      return result;
    }
    let records = owned.get(style);
    let mixed: boolean | undefined;
    for (const { property, role, value, priority, transformed } of changes) {
      try {
        if (role === 'border') mixed ??= hasMixedBorders(style);
        if (records?.has(property) || (role === 'border' && mixed)) {
          result.skipped++;
          continue;
        }
        if (!matches(style, property, value, priority)) {
          result.stale++;
          continue;
        }

        const { r, g, b, a } = transformed;
        style.setProperty(property, `rgba(${r}, ${g}, ${b}, ${a})`, priority);
        // CSSOM may normalize fractional channels or ignore a write entirely.
        const written = style.getPropertyValue(property);
        const writtenPriority = style.getPropertyPriority(property);
        if (written === value && writtenPriority === priority) {
          result.skipped++;
          continue;
        }
        if (!records) {
          records = new Map();
          owned.set(style, records);
        }
        records.set(property, { original: value, priority, written, writtenPriority });
        result.applied++;
      } catch (error) {
        if (!(error instanceof DOMException)) throw error;
        result.failed++;
      }
    }
    return result;
  }

  function restore() {
    const result = { restored: 0, conflicts: 0, failed: 0 };
    for (const [style, records] of owned) {
      if (isDetached(style)) {
        result.conflicts += records.size;
        owned.delete(style);
        continue;
      }
      let mixed: boolean | undefined;
      for (const [property, record] of records) {
        try {
          const { original, priority, written, writtenPriority } = record;
          const border = classifyProperty(property) === 'border';
          if (border) mixed ??= hasMixedBorders(style);
          if ((border && mixed) || !matches(style, property, written, writtenPriority)) {
            // The page took ownership or introduced an ordering conflict.
            result.conflicts++;
          } else {
            style.setProperty(property, original, priority);
            if (!matches(style, property, original, priority)) {
              result.failed++;
              continue;
            }
            result.restored++;
          }
          records.delete(property);
        } catch (error) {
          if (!(error instanceof DOMException)) throw error;
          // Keep only failed writes for a subsequent cleanup attempt.
          result.failed++;
        }
      }
      if (!records.size) owned.delete(style);
    }
    return result;
  }

  return { apply, restore };
}
