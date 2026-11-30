import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { access, readFile, writeFile } from 'node:fs/promises';
import { preview } from 'astro';
import { launch } from 'chrome-launcher';
import lighthouse from 'lighthouse';
import { parseHTML } from 'linkedom';
import { chromium } from 'playwright-core';
import { createAxeContext, findAxeViolations } from './axe-audit.mjs';

const categories = ['performance', 'accessibility', 'best-practices', 'seo'];
const chromePath = process.env.CHROME_PATH || chromium.executablePath();

async function measureLighthouse(url) {
  const chrome = await launch({ chromePath, chromeFlags: ['--headless', '--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    const { lhr } = await lighthouse(url, { port: chrome.port, onlyCategories: categories, logLevel: 'error' });
    assert.ok(!lhr.runtimeError, lhr.runtimeError?.message);
    return Object.fromEntries(categories.map((key) => {
      const score = lhr.categories[key]?.score;
      assert.ok(typeof score === 'number' && score >= 0 && score <= 1, `Missing Lighthouse score for ${key}`);
      return [key, Math.round(score * 100)];
    }));
  } finally {
    chrome.kill();
  }
}

async function measureAxe(origin) {
  const browser = await chromium.launch({ executablePath: chromePath });
  try {
    const context = await createAxeContext(browser, origin);
    return (await findAxeViolations(context, `${origin}/`)).length;
  } finally {
    await browser.close();
  }
}

await access(chromePath, constants.X_OK).catch((cause) => {
  throw new Error('Build audits require Chromium. Run `pnpm exec playwright-core install chromium` or set CHROME_PATH.', { cause });
});

const server = await preview({ server: { host: '127.0.0.1', port: 0 } });
const origin = `http://127.0.0.1:${server.port}`;
let scores;
try {
  scores = await measureLighthouse(`${origin}/`);
  scores.axe = await measureAxe(origin);
} finally {
  await server.stop();
}

// Change only the badges, so the homepage that was measured is the one we ship.
const statement = new URL('../dist/accessibility/index.html', import.meta.url);
const html = await readFile(statement, 'utf8');
const fragment = html.match(/<dl\b[^>]*\bid="homepage-audit"[^>]*>[\s\S]*?<\/dl>/)?.[0];
assert.ok(fragment, 'Missing homepage audit badges in the built statement');
const { document } = parseHTML(fragment);
const badges = document.querySelector('#homepage-audit');
for (const [key, value] of Object.entries(scores)) {
  const badge = badges.querySelector(`[data-audit="${key}"]`);
  assert.ok(badge, `Missing ${key} audit badge`);
  badge.textContent = String(value);
  badge.classList.remove('unmeasured');
  if (key !== 'axe') {
    badge.classList.add('scored');
    badge.style.setProperty('--score', `${value}%`);
  }
}
await writeFile(statement, html.replace(fragment, () => badges.outerHTML));
console.log('Stamped homepage build audit:', scores);
