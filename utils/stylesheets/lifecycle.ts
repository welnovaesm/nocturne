import type { ColorTheme } from '../color';
import { createColorTheme } from '../color/theme';
import { hasMixedBorders } from './classify';
import { observeStylesheets, type SheetEntry } from './inventory';
import { traverseStylesheet } from './traverse';
import { planScope } from './variable-plan';
import { createVariableWriter } from './variable-writer';
import { createDeclarationWriter } from './writer';

type CleanupIssue = 'cleanup-pending' | 'conflict';
export type ScopeStatus = 'active' | 'waiting' | 'incomplete' | 'collision' | 'failed' | CleanupIssue;

function collect(entries: SheetEntry[], excludedNames: ReadonlySet<string>) {
  const styles: CSSStyleDeclaration[] = [];
  const excluded = new Set(excludedNames);
  for (const { owner, status } of entries) {
    // A failed link can expose a non-null sheet. Conversely, the disabled
    // attribute on a style element need not disable the actual sheet.
    if (status === 'failed' || status === 'inaccessible') return 'incomplete';
    const sheet = owner.sheet;
    if (status === 'pending' || !sheet) return 'waiting';
    if (sheet.disabled) continue;
    const access = traverseStylesheet(sheet, rule => {
      if (rule.type === CSSRule.STYLE_RULE) styles.push((rule as CSSStyleRule).style);
      if (rule.constructor.name === 'CSSPropertyRule') excluded.add((rule as CSSPropertyRule).name);
    });
    if (!access.readable || access.inaccessibleImports) return 'incomplete';
    if (access.pendingImports) return 'waiting';
  }
  return { styles, excluded };
}

/** Opt-in, ordinary document scope only. Each inventory report is a fresh synchronous pass. */
export function observeThemeScope(
  doc: Document,
  theme: ColorTheme,
  excludedNames: ReadonlySet<string>,
  report: (status: ScopeStatus) => void,
) {
  const palette = createColorTheme(theme);
  const literals = createDeclarationWriter();
  const variables = createVariableWriter();
  let conflicted = false;

  function retire(): CleanupIssue | null {
    const v = variables.restore();
    const s = literals.restore();
    // Conflicts are released from the logs, so a later successful retry must
    // not erase a conflict seen alongside a transient cleanup failure.
    conflicted ||= v.conflicts > 0 || s.conflicts > 0;
    if (v.pending || s.failed) return 'cleanup-pending';
    return conflicted ? 'conflict' : null;
  }

  function reconcile(entries: SheetEntry[]): ScopeStatus {
    const issue = retire();
    if (issue) return issue;
    if (doc.adoptedStyleSheets.length) return 'incomplete';
    const scope = collect(entries, excludedNames);
    if (typeof scope === 'string') return scope;
    const plan = planScope(scope.styles, palette, scope.excluded);
    if (plan.variables.collision) return 'collision';

    try {
      for (const [style, changes] of plan.literals) {
        // Omit unsafe borders deliberately; other skipped writes are unexpected.
        const safe = changes.some(c => c.role === 'border') && hasMixedBorders(style)
          ? changes.filter(c => c.role !== 'border') : changes;
        const result = literals.apply(style, safe);
        if (result.applied !== safe.length) return retire() ?? 'failed';
      }
      const result = variables.apply(plan.variables);
      if (result.status === 'applied' || result.status === 'empty') return 'active';
      conflicted ||= result.status === 'blocked' || !!result.rollback?.conflicts;
      return retire() ?? 'failed';
    } catch (error) {
      // Never start another activation after an unexpected write failure.
      conflicted = true;
      retire();
      throw error;
    }
  }

  const disconnect = observeStylesheets(doc, entries => {
    const status = reconcile(entries);
    if (status === 'conflict') disconnect();
    report(status);
  });

  /** Calling stop again retries outstanding cleanup without restarting observation. */
  return function stop(): CleanupIssue | 'stopped' {
    disconnect();
    return retire() ?? 'stopped';
  };
}
