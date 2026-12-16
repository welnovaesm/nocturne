import { inspectStylesheet } from './traverse';

type Owner = HTMLStyleElement | HTMLLinkElement | SVGStyleElement;
type Summary = ReturnType<typeof inspectStylesheet>;

function isOwner(node: EventTarget | null): node is Owner {
  return node instanceof Element && (node.localName === 'style' || node.localName === 'link');
}

export interface SheetEntry {
  owner: Owner;
  status: 'pending' | 'failed' | 'readable' | 'inaccessible';
  disabled: boolean;
  rules: Summary | null;
}

/** Observe ordinary document sheets. No adopted sheets, shadow roots or CSSOM-only edits. */
export function observeStylesheets(
  doc: Document,
  report: (entries: SheetEntry[]) => void,
  excludedId?: string,
) {
  const owners = new Set<Owner>();
  const failed = new WeakSet<Owner>();
  const summaries = new WeakMap<CSSStyleSheet, Summary>();
  const dirty = new Set<Owner>();
  let frame: number | undefined;

  function entry(owner: Owner): SheetEntry {
    const sheet = owner.sheet;
    const disabled = !!sheet?.disabled || owner.hasAttribute('disabled');
    if (failed.has(owner) || !sheet) {
      return { owner, disabled, status: failed.has(owner) ? 'failed' : 'pending', rules: null };
    }
    let rules = summaries.get(sheet);
    if (!rules || dirty.has(owner)) {
      rules = inspectStylesheet(sheet);
      summaries.set(sheet, rules);
    }
    return { owner, disabled, status: rules.readable ? 'readable' : 'inaccessible', rules };
  }

  function flush() {
    frame = undefined;
    const ordered = [...owners].sort((a, b) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    );
    const entries = ordered.map(entry);
    dirty.clear();
    report(entries);
  }

  function schedule() {
    frame ??= requestAnimationFrame(flush);
  }

  function update(owner: Owner) {
    const type = owner.getAttribute('type')?.trim().toLowerCase();
    const eligible = owner.getRootNode() === doc && owner.id !== excludedId &&
      (!type || type === 'text/css') &&
      (owner.localName === 'style' || owner.matches('link[rel~="stylesheet" i][href]'));
    if (eligible) owners.add(owner);
    else {
      dirty.delete(owner);
      if (!owners.delete(owner)) return;
    }
    schedule();
  }

  function discover(node: Node) {
    if (!(node instanceof Element)) return;
    if (isOwner(node)) update(node);
    if (node.childElementCount) node.querySelectorAll<Owner>('style,link').forEach(update);
  }

  function resource(event: Event) {
    const owner = event.target;
    if (!isOwner(owner)) return;
    // An import failure must not hide readable siblings in an inline sheet.
    if (event.type === 'error' && owner.localName === 'link') failed.add(owner);
    else failed.delete(owner);
    dirty.add(owner);
    update(owner);
  }

  const observer = new MutationObserver(records => {
    for (const record of records) {
      const owner = record.type === 'characterData' ? record.target.parentElement : record.target;
      if (isOwner(owner)) {
        if (record.type !== 'attributes' || record.attributeName === 'href' || record.attributeName === 'rel') {
          failed.delete(owner);
          dirty.add(owner);
        }
        update(owner);
      }
      if (record.type === 'childList') {
        record.removedNodes.forEach(discover);
        record.addedNodes.forEach(discover);
      }
    }
  });

  doc.addEventListener('load', resource, true);
  doc.addEventListener('error', resource, true);
  observer.observe(doc, {
    subtree: true, childList: true, characterData: true,
    attributes: true, attributeFilter: ['href', 'rel', 'media', 'disabled', 'type'],
  });
  doc.querySelectorAll<Owner>('style,link').forEach(update);
  schedule();

  return () => {
    observer.disconnect();
    doc.removeEventListener('load', resource, true);
    doc.removeEventListener('error', resource, true);
    if (frame !== undefined) cancelAnimationFrame(frame);
    owners.clear();
    dirty.clear();
  };
}
