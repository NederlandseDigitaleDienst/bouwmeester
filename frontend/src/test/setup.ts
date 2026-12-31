import '@testing-library/jest-dom/vitest';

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
