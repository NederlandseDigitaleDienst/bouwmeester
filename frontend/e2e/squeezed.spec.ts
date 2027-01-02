import { test, expect, type Page } from '@playwright/test';
import { installSqueezedCheck, type Clickable } from './squeezed';

/**
 * No text one letter per line, on a narrow phone.
 *
 * It opens every page, clicks what can be clicked there and, where windows
 * open windows, once more inside. After each click it measures every line of
 * text. `scripts/validate-nldd-markup.mjs` catches the usual cause in the
 * source (a full-width container in a row); this catches the ones that only
 * exist on screen.
 *
 * It needs data, or there is nothing to squeeze:
 * `uv run python scripts/seed_long_names.py` in backend/, after the seed, on a
 * throwaway database. No request that changes anything reaches the backend.
 *
 * Run: npx playwright test squeezed --project=mobile --trace off
 */

/** How many clicks deep: 2 also opens what stands inside a window. */
const PAGES: [path: string, clicks: 1 | 2][] = [
  ['/', 2],
  ['/meer', 1],
  ['/corpus', 2],
  ['/tasks?toon=alle', 2],
  ['/tasks?toon=eenheid', 1],
  ['/organisatie', 2],
  ['/people', 2],
  ['/samenwerkingsverbanden', 2],
  ['/orgplaat', 1],
  ['/parlementair', 2],
  ['/debatten', 1],
  ['/opdrachten', 2],
  ['/docs', 1],
  ['/instellingen', 2],
  ['/initiatieven', 1],
  ['/initiatieven/:id', 2],
  ['/initiatieven/:id/casussen', 2],
  ['/initiatieven/:id/updates', 2],
  ['/initiatieven/:id/mensen', 2],
  ['/initiatieven/:id/signalen', 2],
  ['/initiatieven/:id/instellingen', 2],
  ...[
    'requests', 'placements', 'voorstellen', 'vertrokken', 'reconciliation', 'users', 'whitelist', 'eerdere-verzoeken',
    'api-keys', 'eenheden', 'samenvoegen', 'sharing', 'sync-status', 'config', 'schema', 'system', 'auditlog',
  ].map((tab): [string, 1] => [`/admin?tab=${tab}`, 1]),
];

test.use({ viewport: { width: 360, height: 780 } });

/** Waits until the page stops asking for data and drawing. */
async function settle(page: Page) {
  await page.waitForTimeout(250);
  await page.waitForLoadState('networkidle', { timeout: 1500 }).catch(() => {});
  await page.waitForTimeout(100);
}

async function open(page: Page, path: string) {
  // By way of an empty page: a reload would keep the open window in the history.
  await page.goto('about:blank');
  await page.goto(path);
  await expect(page.locator('nldd-page').first()).toBeAttached({ timeout: 15_000 });
  await settle(page);
}

async function listClickables(page: Page) {
  const windows = await page.evaluate(() => window.markOnTop());
  const items = await page.evaluate((onTop) => window.clickables(onTop), windows.length > 0);
  return { windows, items };
}

/** False when it is not there this time. */
async function click(page: Page, item: Clickable) {
  const { items } = await listClickables(page);
  const index = items.findIndex((other) => other.id === item.id);
  if (index < 0) return false;
  await page.evaluate((i) => window.clickOn(i), index);
  await settle(page);
  return true;
}

test.describe('no text one letter per line', () => {
  test.skip(() => test.info().project.name !== 'mobile', 'phone only');
  test.describe.configure({ retries: 0 });

  let initiatief = '';

  test.beforeEach(async ({ page, request, baseURL }) => {
    test.setTimeout(600_000);
    if (!initiatief) {
      // The one from seed_long_names.py: only there every tab holds something.
      const all: { id: string; naam: string }[] = await (await request.get(`${baseURL}/api/initiatieven`)).json();
      initiatief = all.find((i) => /\d$/.test(i.naam))?.id ?? '';
      expect(initiatief, 'run scripts/seed_long_names.py first').not.toBe('');
    }
    await page.addInitScript(installSqueezedCheck);
    await page.route('**/api/**', (route) =>
      ['GET', 'HEAD'].includes(route.request().method())
        ? route.continue()
        : route.fulfill({ status: 503, json: { detail: 'Wijzigen staat uit in deze test.' } }),
    );
  });

  for (const [template, clicks] of PAGES) {
    test(template, async ({ page }) => {
      const path = template.replace(':id', initiatief);
      const found = new Map<string, string>();
      const done = new Set<string>();

      const measure = async (steps: Clickable[]) => {
        for (const hit of await page.evaluate(() => window.squeezedText())) {
          const key = `${hit.path} ${hit.text}`;
          if (found.has(key)) continue;
          const where = [template, ...steps.map((s) => s.label)].join(' > ');
          found.set(key, `"${hit.text}" (${hit.width}px, ${hit.lines} lines) at ${where}\n    ${hit.path}`);
        }
      };

      const explore = async (steps: Clickable[], clicksLeft: number): Promise<void> => {
        const { windows, items } = await listClickables(page);
        // A window looks the same whichever row opened it. Names go out of its
        // title, so one person or task stands for all of them.
        const place = windows.map((w) => w.replace(/[A-Z]\S+( \S+)* \d+/g, '')).join();
        const todo = items.filter((item) => {
          const key = `${place} > ${item.id}`;
          return !done.has(key) && done.add(key);
        });
        for (const item of todo) {
          await open(page, path);
          let there = true;
          for (const step of [...steps, item]) there = there && (await click(page, step));
          if (!there) continue;
          const all = [...steps, item];
          await measure(all);
          if (clicksLeft > 1) await explore(all, clicksLeft - 1);
        }
      };

      await open(page, path);
      await measure([]);
      await explore([], clicks);

      expect([...found.values()].join('\n'), 'text that is squeezed to a few letters per line').toBe('');
    });
  }
});
