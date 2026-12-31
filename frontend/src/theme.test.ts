import { describe, expect, it } from 'vitest';
import indexHtml from '../index.html?raw';
import viteConfig from '../vite.config.ts?raw';
import mainSource from './main.tsx?raw';

/**
 * The theme and the color of the phone's system bars are each written in two
 * files that cannot share a value. When they drift apart nothing fails: the app
 * falls back to lintblauw, or the bars get another color once installed.
 */
describe('theme', () => {
  it('loads the stylesheet of the theme that index.html asks for', () => {
    const theme = indexHtml.match(/data-nldd-theme="([a-z]+)"/)?.[1];
    expect(theme).toBeTruthy();
    expect(mainSource).toContain(`import '@nldd/design-system/styles/themes/${theme}'`);
  });

  it('uses one color for the system bars', () => {
    const page = indexHtml.match(/name="theme-color" content="(#\w+)"/)?.[1];
    expect(page).toBeTruthy();
    expect(viteConfig).toContain(`theme_color: '${page}'`);
  });
});
