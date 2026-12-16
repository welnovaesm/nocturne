import { classifyProperty } from './classify';

export type RuleVisitor = (rule: CSSRule, depth: number) => void;

/** Walk in source order, visiting a group or import before its children. */
export function traverseStylesheet(sheet: CSSStyleSheet, visit: RuleVisitor) {
  const ancestors = new Set<CSSStyleSheet>();
  let inaccessibleImports = 0;
  let pendingImports = 0;

  function walkSheet(current: CSSStyleSheet, depth: number): boolean {
    // Guard the active path only: separate imports can have different conditions.
    if (ancestors.has(current)) return true;
    let rules: CSSRuleList;
    try {
      rules = current.cssRules;
    } catch (error) {
      if ((error as DOMException)?.name === 'SecurityError') return false;
      throw error;
    }
    ancestors.add(current);
    walkRules(rules, depth);
    ancestors.delete(current);
    return true;
  }

  function walkRules(rules: CSSRuleList, depth: number) {
    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i]!;
      visit(rule, depth);
      if (rule.type === CSSRule.IMPORT_RULE) {
        const imported = (rule as CSSImportRule).styleSheet;
        if (!imported) pendingImports++;
        else if (!walkSheet(imported, depth + 1)) inaccessibleImports++;
      } else if ('cssRules' in rule) {
        // CSS nesting means even a style rule may have children.
        walkRules((rule as CSSGroupingRule).cssRules, depth + 1);
      }
    }
  }

  const readable = walkSheet(sheet, 0);
  return { readable, inaccessibleImports, pendingImports };
}

export function inspectStylesheet(sheet: CSSStyleSheet) {
  let styles = 0;
  let media = 0;
  let supports = 0;
  let imports = 0;
  let total = 0;
  const declarations = { total: 0, foreground: 0, background: 0, border: 0, custom: 0 };
  const access = traverseStylesheet(sheet, rule => {
    total++;
    switch (rule.type) {
      case CSSRule.STYLE_RULE: {
        styles++;
        const { style } = rule as CSSStyleRule;
        const count = style.length;
        declarations.total += count;
        for (let i = 0; i < count; i++) {
          const name = style.item(i);
          const role = classifyProperty(name);
          if (role) declarations[role]++;
          else if (name.startsWith('--')) declarations.custom++;
        }
        break;
      }
      case CSSRule.MEDIA_RULE: media++; break;
      case CSSRule.SUPPORTS_RULE: supports++; break;
      case CSSRule.IMPORT_RULE: imports++; break;
    }
  });
  return { ...access, total, styles, media, supports, imports, declarations };
}
