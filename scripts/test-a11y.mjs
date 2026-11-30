import assert from 'node:assert/strict';
import { test } from 'node:test';
import { preview } from 'astro';
import axe from 'axe-core';
import { chromium } from 'playwright-core';

// Exercise each index and a representative entry from each detail template.
const paths = [
  '/',
  '/accessibility/',
  '/blog/',
  '/blog/the-animated-face/',
  '/likes/',
  '/likes/details-so/',
  '/music/',
  '/music/atlantis-tapes/',
  '/projects/',
  '/radio/',
  '/radio/island-city-2021-05-28/',
  '/software/',
  '/software/colour-scheme-generator/',
  '/webrings/',
];

const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test('rendered pages pass automated WCAG 2.2 AA checks', async (t) => {
  const server = await preview({ server: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.stop());
  const origin = `http://127.0.0.1:${server.port}`;

  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext();
  // Test first-party content without depending on third-party embeds or services.
  await context.route('**/*', (route) => {
    return new URL(route.request().url()).origin === origin ? route.continue() : route.abort();
  });

  for (const path of paths) {
    await t.test(path, async () => {
      const page = await context.newPage();
      try {
        const response = await page.goto(`${origin}${path}`);
        assert.equal(response?.status(), 200, `Expected a built page at ${path}`);
        await page.addScriptTag({ content: axe.source });
        const { violations } = await page.evaluate((tags) => window.axe.run({
          runOnly: { type: 'tag', values: tags },
          resultTypes: ['violations'],
        }), tags);
        assert.equal(violations.length, 0, violations.map(({ id, help, helpUrl, nodes }) =>
          `${id}: ${help} (${helpUrl})\n${nodes.map(({ target, failureSummary }) =>
            `  ${JSON.stringify(target)}: ${failureSummary}`).join('\n')}`,
        ).join('\n'));
      } finally {
        await page.close();
      }
    });
  }
});
