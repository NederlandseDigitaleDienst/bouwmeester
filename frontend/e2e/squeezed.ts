/**
 * Runs in the page: finds text that came out one letter per line, and lists
 * what can be clicked. Passed to `page.addInitScript`, so everything it needs
 * stands inside the function.
 */
export interface Squeezed {
  text: string;
  width: number;
  lines: number;
  path: string;
}

export interface Clickable {
  id: string;
  label: string;
}

declare global {
  interface Window {
    squeezedText: () => Squeezed[];
    /** In the windows marked with `data-on-top`, or on the page without one. */
    clickables: (onTop: boolean) => Clickable[];
    clickOn: (index: number) => void;
    markOnTop: () => string[];
  }
}

export function installSqueezedCheck() {
  /** The element around a node as it is drawn: through slots and shadow roots. */
  const around = (node: Node): Element | null => {
    const parent = (node as Element).assignedSlot ?? node.parentNode;
    return parent instanceof ShadowRoot ? parent.host : (parent as Element | null);
  };

  const isForScreenReadersOnly = (from: Element) => {
    for (let el: Element | null = from; el instanceof Element; el = around(el)) {
      if (['nldd-visually-hidden', 'svg', 'style', 'script', 'option'].includes(el.localName)) return true;
      const style = getComputedStyle(el);
      if (style.opacity === '0') return true;
      if (style.position === 'absolute' && style.overflow === 'hidden' && el.clientWidth <= 1) return true;
    }
    return false;
  };

  const pathOf = (from: Element) => {
    const path: string[] = [];
    for (let el: Element | null = from; el instanceof Element && path.length < 8; el = around(el)) {
      if (el.localName === 'slot' || el.localName === 'div') continue;
      const layout = ['layout', 'width'].map((name) => el?.getAttribute(name)).filter(Boolean);
      path.push(el.localName + (layout.length ? `[${layout.join(' ')}]` : ''));
    }
    return path.join(' < ');
  };

  window.squeezedText = () => {
    const found: Squeezed[] = [];
    const range = document.createRange();
    const linesOf = (node: Text, start: number, end: number) => {
      range.setStart(node, start);
      range.setEnd(node, end);
      return new Set([...range.getClientRects()].filter((r) => r.height > 0).map((r) => Math.round(r.top))).size;
    };

    const check = (node: Text) => {
      const text = node.data.trim();
      if (text.length < 3) return;
      const el = around(node);
      if (!el?.checkVisibility({ visibilityProperty: true })) return;
      const lines = linesOf(node, 0, node.length);
      if (!lines) return;
      const width = range.getBoundingClientRect().width;
      // Nothing left at all, a few letters per line for the whole text, or one
      // word cut in three or more: a long word that breaks once is fine.
      let squeezed = width < 4 || (lines >= 3 && text.length / lines <= 4);
      if (!squeezed && lines >= 3) {
        for (const word of node.data.matchAll(/\S{6,}/g)) {
          const pieces = linesOf(node, word.index, word.index + word[0].length);
          if (pieces >= 3 && word[0].length / pieces <= 4) squeezed = true;
        }
      }
      if (squeezed && !isForScreenReadersOnly(el)) {
        found.push({ text: text.slice(0, 60), width: Math.round(width), lines, path: pathOf(el) });
      }
    };

    const walk = (root: Node) => {
      for (const node of root.childNodes) {
        if (node instanceof Text) check(node);
        else if (node instanceof Element) {
          if (node.shadowRoot) walk(node.shadowRoot);
          walk(node);
        }
      }
    };
    walk(document.body);
    return found;
  };

  window.markOnTop = () => {
    document.querySelectorAll('[data-on-top]').forEach((el) => el.removeAttribute('data-on-top'));
    const open = [...document.querySelectorAll('nldd-search,nldd-sheet,nldd-window,nldd-modal-dialog,nldd-menu,nldd-popover')].filter(
      (el) => el.matches(':popover-open') || el.shadowRoot?.querySelector('dialog[open],[popover]:popover-open'),
    );
    open.forEach((el) => el.setAttribute('data-on-top', ''));
    return open.map((el) => el.localName + (el.getAttribute('accessible-label') ?? ''));
  };

  let listed: HTMLElement[] = [];

  window.clickables = (onTop) => {
    const scopes = onTop ? document.querySelectorAll('[data-on-top]') : [document.body];
    const seen = new Map<string, number>();
    const result: Clickable[] = [];
    listed = [];
    for (const scope of scopes) {
      const all = scope.querySelectorAll(
        'nldd-button,nldd-icon-button,nldd-list-item,nldd-list-item-segment,nldd-segmented-control-item,nldd-menu-item,nldd-card',
      );
      for (const el of all) {
        // The menu of the app: those are the other pages.
        if (!onTop && el.closest('nav,[slot="primary-sidebar"],nldd-list[type="navigation"]')) continue;
        const box = el.getBoundingClientRect();
        if (!box.width || !box.height || !el.checkVisibility({ visibilityProperty: true })) continue;
        const target = el.shadowRoot?.querySelector<HTMLElement>('button:not([disabled]),a[href],[role="menuitem"]');
        if (!target) continue;
        const named = el as HTMLElement & { accessibleLabel?: string; text?: string };
        const label = (el.getAttribute('accessible-label') || named.accessibleLabel || named.text || el.textContent || '')
          .trim()
          .replace(/\s+/g, ' ');
        if (/uitloggen|download|exporteer/i.test(label)) continue;
        // The rows of one list are built the same, so the first two will do.
        const isRow = /list-item|card/.test(el.localName);
        const list = el.closest('nldd-list');
        const segment = el.closest('nldd-list-item')?.querySelectorAll('nldd-list-item-segment');
        const id = isRow
          ? `${el.localName} ${list?.getAttribute('accessible-label') ?? [...document.querySelectorAll('nldd-list')].indexOf(list!)} ${segment ? [...segment].indexOf(el) : ''}`
          : `${el.localName} ${label.replace(/\d+/g, '')}`;
        const count = (seen.get(id) ?? 0) + 1;
        seen.set(id, count);
        if (count > (isRow ? 2 : 1)) continue;
        listed.push(target);
        result.push({ id: `${id} #${count}`, label: label.slice(0, 50) || id });
      }
    }
    return result;
  };

  window.clickOn = (index) => listed[index].click();
}
