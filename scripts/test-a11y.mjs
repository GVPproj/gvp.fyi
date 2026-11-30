import assert from 'node:assert/strict';
import { test } from 'node:test';
import { preview } from 'astro';
import { chromium } from 'playwright-core';
import { createAxeContext, findAxeViolations } from './axe-audit.mjs';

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

test('rendered pages pass automated WCAG 2.2 AA checks', async (t) => {
  const server = await preview({ server: { host: '127.0.0.1', port: 0 } });
  t.after(() => server.stop());
  const origin = `http://127.0.0.1:${server.port}`;

  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await createAxeContext(browser, origin);

  for (const path of paths) {
    await t.test(path, async () => {
      const violations = await findAxeViolations(context, `${origin}${path}`);
      assert.equal(violations.length, 0, violations.map(({ id, help, helpUrl, nodes }) =>
        `${id}: ${help} (${helpUrl})\n${nodes.map(({ target, failureSummary }) =>
          `  ${JSON.stringify(target)}: ${failureSummary}`).join('\n')}`,
      ).join('\n'));
    });
  }
});
