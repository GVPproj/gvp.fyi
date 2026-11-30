import assert from 'node:assert/strict';
import axe from 'axe-core';

const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

export async function createAxeContext(browser, origin) {
  const context = await browser.newContext();
  // Audit first-party content without depending on third-party embeds or services.
  await context.route('**/*', (route) => {
    return new URL(route.request().url()).origin === origin ? route.continue() : route.abort();
  });
  return context;
}

export async function findAxeViolations(context, url) {
  const page = await context.newPage();
  try {
    const response = await page.goto(url);
    assert.equal(response?.status(), 200, `Expected a built page at ${url}`);
    await page.addScriptTag({ content: axe.source });
    const { violations } = await page.evaluate((tags) => window.axe.run({
      runOnly: { type: 'tag', values: tags },
      resultTypes: ['violations'],
    }), tags);
    return violations;
  } finally {
    await page.close();
  }
}
