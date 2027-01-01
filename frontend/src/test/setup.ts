import '@testing-library/jest-dom/vitest';
import { vi } from 'vitest';

// The editor registers itself when one shows, and jsdom has no form-associated
// elements for it to run on. Unregistered it is a plain element, like the rest.
vi.mock('@/components/nldd/loadRichTextEditor', () => ({ loadRichTextEditor: () => Promise.resolve() }));

// jsdom has no matchMedia. Nothing matches, which is the desktop layout; a test
// about the phone replaces it.
if (!window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  });
}

// A test has no screen to wait for.
vi.mock('@/hooks/useAfterPaint', () => ({ useAfterPaint: () => true }));
