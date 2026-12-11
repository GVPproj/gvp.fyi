import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { createBuildFixture } from './build-fixture.js';

const desktopViewport = { width: 1440, height: 900 };
let workspace, server, browser, origin;
before(async () => {
  if (process.env.LAYOUT_TEST_ORIGIN) {
    origin = process.env.LAYOUT_TEST_ORIGIN;
  } else {
    workspace = await createBuildFixture('detail-layout');
    await workspace.build();
    server = createServer(async (request, response) => {
      const pathname = new URL(request.url, 'http://localhost').pathname;
      try {
        const file = pathname.endsWith('/') ? `${pathname}index.html` : pathname;
        const type = file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'text/javascript' : file.endsWith('.html') ? 'text/html' : 'application/octet-stream';
        response.setHeader('Content-Type', type);
        response.end(await readFile(join(workspace.directory, 'dist', file)));
      } catch {
        response.writeHead(404).end();
      }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = `http://127.0.0.1:${server.address().port}`;
  }
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  await workspace?.cleanup();
});

test('Homepage rows shrink to their captions when the cards reflow', async () => {
  const page = await browser.newPage({ viewport: { width: 768, height: 800 } });
  try {
    await page.goto(`${origin}/`);
    const row = page.locator('.home-latest section').first();
    await page.waitForFunction(() => document.querySelector('.home-latest section')?.style.getPropertyValue('--first-row-height'));
    for (const [width, expected] of [[768, [2, 2]], [1151, [5]], [920, [4]]]) {
      await page.setViewportSize({ width, height: 800 });
      const { counts, space } = await row.evaluate(async section => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const cards = Array.from(section.querySelectorAll('li > a'), link => link.getBoundingClientRect()).filter(rect => rect.width);
        const tops = [...new Set(cards.map(rect => rect.top))];
        return {
          counts: tops.map(top => cards.filter(rect => rect.top === top).length),
          space: section.getBoundingClientRect().bottom - Math.max(...cards.map(rect => rect.bottom)),
        };
      });
      assert.deepEqual(counts, expected);
      assert.ok(space <= 26, `Excess space below captions at ${width}px: ${space}px`);
    }
  } finally {
    await page.close();
  }
});

test('Themed cursors preserve interaction states and native fallbacks', async () => {
  const page = await browser.newPage({ viewport: desktopViewport, colorScheme: 'dark' });
  try {
    await page.goto(`${origin}/`);
    const cursor = selector => page.locator(selector).first().evaluate(element => getComputedStyle(element).cursor);
    const expectCursor = async (selector, name, hotspot, fallback) => {
      assert.equal(await cursor(selector), `url("${origin}/cursors/atom-one-dark/${name}.png") ${hotspot}, ${fallback}`);
    };
    await expectCursor('body', 'default', '0 0', 'default');
    await expectCursor('a[href]', 'pointer', '5 0', 'pointer');
    await expectCursor('button:enabled', 'pointer', '5 0', 'pointer');
    await expectCursor('.home-intro a', 'pointer', '5 0', 'pointer');
    await expectCursor('.home-intro p', 'text', '15 15', 'text');

    // Decode the actual assets, not just the CSS declarations.
    for (const name of ['default', 'pointer', 'text', 'ns-resize', 'progress']) {
      assert.deepEqual(await page.evaluate(async name => {
        const image = new Image();
        image.src = `/cursors/atom-one-dark/${name}.png`;
        await image.decode();
        return [image.naturalWidth, image.naturalHeight];
      }, name), [32, 32]);
    }

    await page.evaluate(() => document.documentElement.setAttribute('data-navigation-loading', ''));
    await expectCursor('a[href]', 'progress', '0 8', 'progress');
    await expectCursor('.home-intro p', 'progress', '0 8', 'progress');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expectCursor('body', 'progress', '0 8', 'progress');
    await page.evaluate(() => document.documentElement.removeAttribute('data-navigation-loading'));

    await page.emulateMedia({ forcedColors: 'active' });
    assert.equal(await cursor('body'), 'default');
    assert.equal(await cursor('a[href]'), 'pointer');
    assert.equal(await cursor('.home-intro p'), 'text');

    await page.emulateMedia({ forcedColors: 'none' });
    await expectCursor('.header-actions [data-mini-player] button:disabled', 'default', '0 0', 'default');
  } finally {
    await page.close();
  }

  const touch = await browser.newPage({ isMobile: true, hasTouch: true });
  try {
    await touch.goto(`${origin}/`);
    assert.equal(await touch.locator('body').evaluate(element => getComputedStyle(element).cursor), 'default');
    assert.equal(await touch.locator('a[href]').first().evaluate(element => getComputedStyle(element).cursor), 'pointer');
  } finally {
    await touch.close();
  }
});

test('The theme toggle follows system preference until overridden and remembers the choice', async () => {
  const page = await browser.newPage({ viewport: desktopViewport, colorScheme: 'light', reducedMotion: 'reduce' });
  try {
    await page.goto(`${origin}/`);
    const root = page.locator('html');
    const darkAction = page.getByRole('button', { name: 'Switch to dark theme' });
    const lightAction = page.getByRole('button', { name: 'Switch to light theme' });
    const palette = () => root.evaluate(element => {
      const style = getComputedStyle(element);
      return [style.colorScheme, style.backgroundColor, style.color, style.cursor];
    });
    assert.deepEqual((await palette()).slice(0, 3), ['light', 'rgb(255, 255, 255)', 'rgb(10, 11, 16)']);
    assert.match((await palette())[3], /\/cursors\/atom-one-light\/default\.png/);
    await page.emulateMedia({ forcedColors: 'active' });
    assert.equal((await palette())[3], 'default');
    await page.emulateMedia({ forcedColors: 'none', colorScheme: 'dark' });
    await lightAction.waitFor();
    assert.deepEqual((await palette()).slice(0, 3), ['dark', 'rgb(16, 18, 38)', 'rgb(245, 245, 255)']);
    await lightAction.focus();
    await page.keyboard.press('Space');
    assert.equal(await root.getAttribute('data-theme'), 'light');
    assert.equal(await darkAction.evaluate(button => button === document.activeElement), true);

    await page.setViewportSize({ width: 390, height: 844 });
    const openMenu = page.getByRole('button', { name: 'Open menu' });
    await openMenu.click();
    const mobileTheme = page.getByRole('button', { name: 'Toggle theme' });
    await mobileTheme.click();
    assert.equal(await root.getAttribute('data-theme'), 'dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.evaluate(() => document.addEventListener('astro:after-swap', () => {
      document.body.dataset.themeAtSwap = document.documentElement.dataset.theme;
    }, { once: true }));
    await page.getByRole('navigation', { name: 'Mobile navigation' }).getByRole('link', { name: 'Radio', exact: true }).click();
    await page.waitForURL('**/radio/');
    assert.equal(await page.locator('body').getAttribute('data-theme-at-swap'), 'dark');
    await page.reload();
    await openMenu.click();
    await mobileTheme.waitFor();
    assert.equal(await root.getAttribute('data-theme'), 'dark');
  } finally {
    await page.close();
  }
});

test('motion follows the system until toggled, then stays off across navigation and reload', async () => {
  const page = await browser.newPage({ viewport: desktopViewport, reducedMotion: 'reduce' });
  try {
    await page.goto(`${origin}/`);
    const turnOn = page.getByRole('button', { name: 'Turn motion on' });
    const turnOff = page.getByRole('button', { name: 'Turn motion off' });
    const animation = () => page.locator('.motion-toggle:visible .wave-track').first().evaluate(el => getComputedStyle(el).animationName);
    await turnOn.waitFor();
    assert.equal(await animation(), 'none');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await turnOff.focus();
    assert.notEqual(await animation(), 'none');
    await page.keyboard.press('Space');
    await turnOn.waitFor();
    assert.equal(await animation(), 'none');
    assert.equal(await page.locator('.home .sig path').first().evaluate(el => getComputedStyle(el).animationName), 'none');
    await page.locator('.desktop').getByRole('link', { name: 'Radio', exact: true }).click();
    await page.waitForURL('**/radio/');
    await turnOn.waitFor();
    await page.reload();
    await turnOn.click();
    assert.notEqual(await animation(), 'none');
  } finally {
    await page.close();
  }
});

test('the pinned header spans the viewport while detail articles stay centered', async () => {
  const page = await browser.newPage();
  // No external embeds are needed to measure the local layout.
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  try {
    for (const width of [1564, 768, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(`${origin}/about/`);
      const testimonials = await page.locator('#testimonials').boundingBox();
      await page.goto(`${origin}/accessibility/`);
      const statement = page.locator('.statement-copy');
      const statementBox = await statement.boundingBox();
      assert.equal(statementBox.width, testimonials.width);
      assert.equal(statementBox.x, testimonials.x);
      assert.equal(await statement.evaluate(el => getComputedStyle(el).textAlign), 'start');
      const statementHeading = page.locator('main h1');
      assert.equal((await statementHeading.boundingBox()).x, statementBox.x);
      assert.equal(await statementHeading.evaluate(el => getComputedStyle(el).textAlign), 'start');
      assert.equal(await statementHeading.evaluate(el => getComputedStyle(el).fontWeight), '500');

      await page.goto(`${origin}/blog/`);
      for (const heading of await page.locator('main h2').all()) {
        assert.equal((await heading.boundingBox()).x, statementBox.x);
        assert.equal(await heading.evaluate(el => getComputedStyle(el).textAlign), 'start');
      }
      for (const link of await page.locator('main li a').all()) {
        assert.equal((await link.boundingBox()).x, statementBox.x);
        assert.equal(await link.evaluate(el => getComputedStyle(el).textAlign), 'start');
      }
      for (const path of ['/likes/john-heward/', '/music/the-lookout/', '/software/tipbox/', '/radio/afw-2026-10-20/', '/blog/the-agent-shepherd/']) {
        await page.goto(`${origin}${path}`);
        await page.evaluate(() => document.fonts.ready);
        assert.equal(await page.locator('main article h1').evaluate(el => getComputedStyle(el).textAlign), 'start', path);
        const boxes = await page.locator('.site-header, main article').evaluateAll(elements => elements.map(element => {
          const { x, width } = element.getBoundingClientRect();
          return { x, width };
        }));
        assert.equal(boxes.length, 2, path);
        const [header, article] = boxes;
        // The root layout box excludes the reserved scrollbar gutter.
        const layoutWidth = await page.locator('html').evaluate(el => el.getBoundingClientRect().width);
        assert.equal(header.x, 0, path);
        assert.equal(header.width, layoutWidth, path);
        assert.equal(await page.getByRole('contentinfo').locator('.site-badges').count(), 1, path);
        // Center the article on the spacing grid with whole cells on either side.
        const cell = 8;
        const columnWidth = path.startsWith('/blog/') ? testimonials.width : Math.min(84 * cell, Math.floor((layoutWidth - 48) / (2 * cell)) * 2 * cell);
        assert.ok(Math.abs(article.width - columnWidth) < 1, `${path} at ${width}: article width ${article.width}`);
        assert.ok(Math.abs(article.x - (layoutWidth - columnWidth) / 2) < 1, `${path} at ${width}: article not centered`);
        if (path === '/blog/the-agent-shepherd/') {
          await page.evaluate(() => window.scrollTo({ top: 500, behavior: 'instant' }));
          assert.ok(await page.evaluate(() => window.scrollY > 0));
          assert.equal((await page.locator('.site-header').boundingBox()).y, 0, `header stays pinned at ${width}px`);
        }
      }
    }
  } finally {
    await page.close();
  }
});

test('music rows stay aligned with the signature and header controls fit the viewport', async () => {
  const page = await browser.newPage();
  try {
    for (const width of [1921, 1456, 1332, 1331, 1023, 768, 767, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${origin}/music/`);
      await page.evaluate(() => document.fonts.ready);
      const { x, y, cell, edges } = await page.evaluate(() => ({
        x: document.body.getBoundingClientRect().width / 2,
        y: document.querySelector('main').getBoundingClientRect().top,
        cell: parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--grid-cell')) * parseFloat(getComputedStyle(document.documentElement).fontSize),
        edges: Array.from(document.querySelectorAll('.content-row, .content-preview'), el => el.getBoundingClientRect().toJSON()).filter(box => box.width),
      }));
      assert.ok(edges.length > 4);
      const row = edges[0];
      const lastBadge = await page.locator('footer .site-badges a').last().boundingBox();
      assert.equal(lastBadge.x + lastBadge.width, row.right, `footer inset at ${width}px`);
      const signature = await page.locator('.site-header .home .sig').boundingBox();
      assert.equal(signature.x, row.left, `signature inset at ${width}px`);
      const desktop = width >= 1332;
      const preferences = page.locator('.header-preferences');
      const menu = page.getByRole('button', { name: 'Open menu' });
      if (desktop) {
        assert.ok(await menu.isHidden());
        const player = await page.locator('.header-actions [data-mini-player]').boundingBox();
        const nav = await page.locator('nav.desktop').boundingBox();
        assert.ok(signature.x + signature.width <= nav.x);
        assert.equal(player.x + player.width, row.right, `player inset at ${width}px`);
        const middle = signature.y + signature.height / 2;
        for (const box of [nav, player]) assert.ok(box.y <= middle && middle <= box.y + box.height, `single header row at ${width}px`);
        let right = nav.x + nav.width;
        for (const setting of ['motion', 'theme']) {
          const box = await preferences.locator(`[data-${setting}-toggle]`).boundingBox();
          assert.ok(box && right <= box.x && box.x + box.width <= player.x, `${setting} fits between navigation and player at ${width}px`);
          assert.equal(box.y + box.height / 2, player.y + player.height / 2);
          right = box.x + box.width;
        }
      } else {
        assert.ok(await preferences.isHidden());
        const box = await menu.boundingBox();
        const nav = await page.locator('.site-header nav.desktop').boundingBox();
        if (width >= 768) {
          assert.ok(nav && signature.x + signature.width <= nav.x && nav.x + nav.width <= box.x, `inline navigation fits at ${width}px`);
        } else {
          assert.deepEqual(await page.locator('.site-header :is(a,button):visible').evaluateAll(nodes => nodes.map(el => el.tagName)), ['A', 'BUTTON']);
        }
        assert.ok(signature.x + signature.width <= box.x);
        assert.equal(box.x + box.width, row.right, `menu inset at ${width}px`);
        assert.ok(box.y <= signature.y + signature.height / 2 && signature.y + signature.height / 2 <= box.y + box.height);
      }
      for (const box of edges) {
        for (const offset of [box.left - x, box.right - x, box.top - y, box.bottom - y]) {
          assert.ok(Math.abs(offset - Math.round(offset / cell) * cell) < 0.1, `off-grid edge at ${width}px: ${offset}`);
        }
      }
    }
  } finally {
    await page.close();
  }
});

test('the three badges appear once, right-aligned in the site footer across layouts', async () => {
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  try {
    for (const width of [1332, 1331, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`${origin}/`);
      assert.equal(await page.getByRole('button', { name: /Under construction/ }).count(), 0);
      assert.equal(await page.locator('.site-badges').count(), 1);
      const footer = page.getByRole('contentinfo');
      assert.equal(await footer.count(), 1);
      const links = footer.locator('.site-badges');
      assert.equal(await links.getByRole('link').count(), 3);
      const webrings = await links.getByRole('link', { name: 'Webrings' }).boundingBox();
      const rss = await links.getByRole('link', { name: 'RSS Feed' }).boundingBox();
      const accessibility = await links.getByRole('link', { name: 'Accessibility statement' }).boundingBox();
      const notice = footer.locator('small');
      assert.equal(await notice.textContent(), `© ${new Date().getFullYear()}`);
      const credit = await notice.boundingBox();
      const leftEdge = await footer.evaluate(el => el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft));
      assert.equal(credit.x, leftEdge, `copyright aligns left at ${width}px`);
      assert.ok(credit.x + credit.width < webrings.x && Math.abs(credit.y + credit.height / 2 - webrings.y - webrings.height / 2) < 1,
        `copyright sits to the left of the badges at ${width}px`);
      const gap = await links.evaluate(el => parseFloat(getComputedStyle(el).columnGap));
      assert.equal(rss.x, webrings.x + webrings.width + gap);
      assert.equal(rss.y, webrings.y);
      assert.equal(accessibility.x, rss.x + rss.width + gap);
      assert.equal(accessibility.y, rss.y);
      const rightEdge = await footer.evaluate(el => el.getBoundingClientRect().right - parseFloat(getComputedStyle(el).paddingRight));
      assert.equal(accessibility.x + accessibility.width, rightEdge, `badge row aligns right at ${width}px`);
    }
  } finally {
    await page.close();
  }
});

test('music journal cassette players fill the blog post width', async () => {
  const page = await browser.newPage();
  try {
    for (const width of [1564, 768, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(`${origin}/blog/music-journal-nov-26-2026/`);
      const { bodyWidth, playerWidth, deckWidth, renderedRatio, originalRatio, frameHeight, deckHeight } = await page.locator('.post-body').evaluate(body => {
        const player = body.querySelector('.music-player');
        const frame = body.querySelector('[data-deck-scale]');
        const deck = body.querySelector('.deck');
        const deckBox = deck.getBoundingClientRect();
        return {
          bodyWidth: body.getBoundingClientRect().width,
          playerWidth: player.getBoundingClientRect().width,
          deckWidth: deckBox.width,
          deckHeight: deckBox.height,
          frameHeight: frame.getBoundingClientRect().height,
          renderedRatio: deckBox.width / deckBox.height,
          originalRatio: deck.offsetWidth / deck.offsetHeight,
        };
      });
      assert.ok(Math.abs(playerWidth - bodyWidth) < 1, `at ${width}px: player is ${playerWidth}px wide in a ${bodyWidth}px post`);
      assert.ok(Math.abs(deckWidth - bodyWidth) < 1, `at ${width}px: deck is ${deckWidth}px wide in a ${bodyWidth}px post`);
      assert.ok(Math.abs(renderedRatio - originalRatio) < 0.001, `at ${width}px: recorder should retain its aspect ratio`);
      assert.ok(Math.abs(frameHeight - deckHeight) < 1, `at ${width}px: frame should match the scaled recorder height`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    }
  } finally {
    await page.close();
  }
});

test('plain blog posts do not load cassette player styles', async () => {
  const page = await browser.newPage();
  try {
    await page.goto(`${origin}/blog/the-agent-shepherd/`);
    assert.equal(await page.locator('music-deck').count(), 0);
    const stylesheets = await page.locator('link[rel="stylesheet"]').evaluateAll(links => links.map(link => link.href));
    assert.equal(stylesheets.some(url => /music-?player/i.test(url)), false);
  } finally {
    await page.close();
  }
});

test('the homepage portrait tracks from a stationary frame and releases outside its range', async () => {
  const page = await browser.newPage({ viewport: desktopViewport, reducedMotion: 'no-preference' });
  try {
    await page.goto(`${origin}/`);
    await page.evaluate(() => customElements.whenDefined('home-portrait'));
    const frame = page.locator('home-portrait');
    const drawing = frame.locator('svg > path');
    const bounds = await frame.boundingBox();
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height / 2;
    await page.mouse.move(x - 100, y - 80);
    await page.waitForFunction(() => parseFloat(getComputedStyle(document.querySelector('home-portrait svg')).rotate) > 0);
    assert.ok(await drawing.getAttribute('filter'));
    assert.deepEqual(await frame.boundingBox(), bounds);

    await page.mouse.move(1, 1);
    await page.waitForFunction(() => !document.querySelector('home-portrait svg > path').hasAttribute('filter'));
    assert.equal(await frame.evaluate(el => el.style.getPropertyValue('--face-tilt')), '');
  } finally {
    await page.close();
  }
});

test('the homepage holds its first-paint layout while the font and player scripts load', async () => {
  for (const width of [390, 768, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    let releaseFonts, releaseScripts;
    const fonts = new Promise(resolve => { releaseFonts = resolve; });
    const scripts = new Promise(resolve => { releaseScripts = resolve; });
    try {
      await page.route('https://cdn.fontshare.com/**/*.woff2', async route => {
        await fonts;
        await route.continue();
      });
      await page.route('**/_astro/*.js', async route => {
        await scripts;
        await route.continue();
      });
      await page.addInitScript(() => {
        window.homeShifts = [];
        new PerformanceObserver(list => {
          window.homeShifts.push(...list.getEntries().filter(entry => !entry.hadRecentInput).map(entry => entry.value));
        }).observe({ type: 'layout-shift', buffered: true });
      });
      await page.goto(`${origin}/`, { waitUntil: 'commit' });
      await page.locator('.site-header').waitFor();
      await page.waitForFunction(() => document.querySelector('main') && getComputedStyle(document.querySelector('main')).display === 'flex');
      await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint').length > 0);
      const geometry = () => Promise.all([
        page.locator('.site-header, .home-intro, main .face').evaluateAll(nodes =>
          nodes.map(node => node.getBoundingClientRect().toJSON())),
        page.locator(width < 1332 ? '.menu-toggle:visible' : '.header-preferences .theme-toggle').boundingBox(),
      ]);
      const before = await geometry();
      const [[, intro, face]] = before;
      assert.ok(width >= 896 ? face.left >= intro.right : face.top >= intro.bottom, `portrait placement at ${width}px`);
      assert.match(await page.locator('body').evaluate(el => getComputedStyle(el).fontFamily), /General Sans/);
      assert.equal(await page.locator('body').evaluate(el => getComputedStyle(el, '::before').content), 'none');
      assert.equal(await page.locator('.site-header').evaluate(el => getComputedStyle(el).borderBottomWidth), '1px');
      assert.equal(await page.locator('main audio[controls]:visible').count(), 0, `native controls flashed at ${width}px`);

      releaseFonts();
      releaseScripts();
      await page.locator('[data-mini-player]:not([inert])').waitFor({ state: 'attached' });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForFunction(() => document.readyState === 'complete');
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.deepEqual(await geometry(), before, `homepage geometry changed at ${width}px`);
      assert.deepEqual(await page.evaluate(() => window.homeShifts), [], `homepage shifted at ${width}px`);
    } finally {
      releaseFonts();
      releaseScripts();
      await page.close();
    }
  }
});

test('the header CD player keeps playback across navigation and the switch to the drawer', async () => {
  const page = await browser.newPage({ viewport: desktopViewport });
  try {
    await page.goto(`${origin}/blog/the-agent-shepherd/`);
    const mini = page.locator('[data-mini-player]');
    const desktopMini = page.locator('.header-actions [data-mini-player]');
    await desktopMini.waitFor({ state: 'visible' });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    const play = mini.getByRole('button', { name: 'Play', exact: true });
    await play.click();
    const audio = page.locator('#cd-playback audio');
    await page.waitForFunction(() => document.querySelector('#cd-playback audio').currentTime > 0);
    const originalAudio = await audio.elementHandle();

    await page.locator('header a.home').click();
    await page.waitForURL(`${origin}/`);
    await desktopMini.waitFor({ state: 'visible' });
    assert.equal(await mini.count(), 1);
    assert.ok(await audio.evaluate((el, original) => el === original && !el.paused, originalAudio));
    assert.equal(await desktopMini.locator('.lcd [data-mode]').textContent(), 'PLAY');
    await page.waitForFunction(() => {
      const banks = document.querySelectorAll('[data-mini-player] [data-meter-bank]');
      return banks.length === 2 && [...banks].every(bank => !getComputedStyle(bank).clipPath.includes('100%'));
    });

    await page.setViewportSize({ width: 320, height: 740 });
    await page.getByRole('button', { name: 'Open menu' }).click();
    const mobileMini = page.locator('#site-nav [data-mini-player]');
    await mobileMini.waitFor({ state: 'visible' });
    await mobileMini.getByRole('button', { name: 'Pause', exact: true }).click();
    assert.ok(await audio.evaluate(el => el.paused));
    await mobileMini.locator('[data-mode]').filter({ hasText: 'PAUSE' }).waitFor({ state: 'attached' });
  } finally {
    await page.close();
  }
});

test('header nav and CD transport show the same unclipped keyboard ring as content links', async () => {
  for (const colorScheme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: desktopViewport, colorScheme });
    try {
      await page.goto(`${origin}/`);
      await page.keyboard.press('Tab');
      const content = page.locator('.home-intro a').first();
      await content.focus();
      const ringColor = await content.evaluate(el => getComputedStyle(el).outlineColor);
      const header = page.locator('.site-header');
      for (const target of [header.locator('.desktop a:visible').first(), header.locator('[data-mini-player] button:enabled').first()]) {
        await target.focus();
        const ring = await target.evaluate(el => {
          const css = getComputedStyle(el);
          const outset = parseFloat(css.outlineWidth) + parseFloat(css.outlineOffset);
          const rect = el.getBoundingClientRect();
          return {
            visible: el.matches(':focus-visible') && css.outlineStyle === 'solid' && parseFloat(css.outlineWidth) >= 2,
            color: css.outlineColor,
            fits: rect.top >= outset && rect.bottom + outset <= innerHeight && rect.left >= outset && rect.right + outset <= document.documentElement.clientWidth,
          };
        });
        assert.deepEqual(ring, { visible: true, color: ringColor, fits: true });
      }
    } finally {
      await page.close();
    }
  }
});

test('the desktop player LCD opens below the header on hover or transport focus', async () => {
  const page = await browser.newPage({ viewport: desktopViewport });
  try {
    await page.goto(`${origin}/`);
    const mini = page.locator('.header-actions [data-mini-player]:not([inert])');
    await mini.waitFor();
    const lcd = mini.locator('.lcd');
    assert.ok(await lcd.isHidden());
    await mini.hover();
    await lcd.waitFor({ state: 'visible' });
    assert.equal(await lcd.evaluate(el => el.offsetTop), await mini.evaluate(el => el.clientHeight));
    const [{ title }] = JSON.parse(await page.locator('#cd-playback').getAttribute('data-tracks'));
    assert.equal(await lcd.locator('.track-title').textContent(), title);
    assert.equal(await lcd.locator('[data-track]').textContent(), '01');
    assert.equal(await lcd.locator('[data-time]').textContent(), '0:00');
    assert.equal(await lcd.locator('[data-mode]').textContent(), 'STOP');
    await page.mouse.move(0, 0);
    await lcd.waitFor({ state: 'hidden' });
    await mini.getByRole('button', { name: 'Play', exact: true }).focus();
    await lcd.waitFor({ state: 'visible' });
    await page.locator('header a.home').focus();
    await lcd.waitFor({ state: 'hidden' });
  } finally {
    await page.close();
  }
});

test('the nav CD player keeps keyboard focus reachable across the responsive breakpoint', async () => {
  const page = await browser.newPage({ viewport: { width: 1331, height: 740 } });
  try {
    await page.goto(`${origin}/`);
    const menu = page.getByRole('button', { name: 'Open menu', exact: true });
    const play = page.locator('[data-mini-player]').getByRole('button', { name: 'Play', exact: true });
    const hasFocus = locator => locator.evaluate(element => element === document.activeElement);

    await menu.click();
    await play.waitFor({ state: 'visible' });
    await play.focus();
    const mini = page.locator('[data-mini-player]');
    const original = await mini.elementHandle();
    await page.setViewportSize({ width: 1332, height: 740 });
    await page.locator('.header-actions .header-preferences + [data-mini-player]').waitFor({ state: 'visible' });
    assert.ok(await hasFocus(play), 'the same transport control keeps focus on desktop');

    assert.ok(await mini.evaluate((el, original) => el === original, original));
    await page.setViewportSize({ width: 1331, height: 740 });
    await page.locator('#site-nav .drawer-preferences + [data-mini-player]').waitFor({ state: 'attached' });
    assert.ok(await mini.evaluate((el, original) => el === original, original));
    assert.ok(await hasFocus(menu), 'focus moves to the menu button when the player is hidden');
  } finally {
    await page.close();
  }
});

test('the homepage CD plays after visiting About and returning', async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 740 }, colorScheme: 'dark' });
  try {
    await page.goto(`${origin}/`);
    const mini = page.locator('[data-mini-player]');
    const menu = page.getByRole('button', { name: 'Open menu' });
    const menuBox = await menu.boundingBox();
    assert.equal(320 - (menuBox.x + menuBox.width), 8, 'menu sits at the right edge of the header');
    assert.equal(await menu.evaluate(el => getComputedStyle(el).borderWidth), '0px');
    const visitAbout = async () => {
      await menu.click();
      await page.getByRole('navigation', { name: 'Mobile navigation' }).getByRole('link', { name: 'About', exact: true }).click();
      await page.waitForURL(`${origin}/about/`);
      await page.getByRole('heading', { name: 'About', exact: true }).waitFor({ state: 'visible' });
    };
    assert.ok(await mini.isHidden());
    await visitAbout();
    assert.ok(await mini.isHidden());
    await page.goBack();
    await page.waitForURL(`${origin}/`);

    const audio = page.locator('#cd-playback audio');
    const originalAudio = await audio.elementHandle();
    const [{ src: firstSrc }, { src: selected, title: secondTitle }] =
      JSON.parse(await page.locator('#cd-playback').getAttribute('data-tracks'));
    await menu.click();
    await mini.getByRole('button', { name: 'Next track' }).press('Space');
    assert.equal(await mini.getByRole('status').textContent(), secondTitle);
    const play = mini.getByRole('button', { name: 'Play', exact: true });
    const playIcon = await play.locator('path').getAttribute('d');
    await play.press('Space');
    const waitForTrack = src => page.waitForFunction(path => {
      const audio = document.querySelector('#cd-playback audio');
      return !audio.paused && audio.currentTime > 0 && new URL(audio.currentSrc).pathname === path;
    }, src);
    await waitForTrack(selected);
    assert.ok(await mini.locator('.lcd').isHidden());
    assert.equal(await play.locator('path').getAttribute('d'), playIcon);
    await play.press('Space');
    assert.equal(await audio.evaluate(el => el.paused), false);
    await mini.getByRole('button', { name: 'Pause', exact: true }).press('Space');
    assert.ok(await audio.evaluate(el => el.paused && el.currentTime > 0));
    await play.press('Space');
    assert.equal(await audio.evaluate(el => el.paused), false);
    assert.equal(page.url(), `${origin}/`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.keyboard.press('Escape');
    await visitAbout();
    const assertPlayerLayout = async (mobile) => {
      const container = page.locator(mobile ? '#site-nav .drawer-panel' : '.header-actions');
      await container.locator('[data-mini-player]').waitFor({ state: 'visible' });
      if (mobile) await page.waitForFunction(() =>
        getComputedStyle(document.querySelector('#site-nav .drawer-panel')).transform === 'none');
      assert.equal(await mini.count(), 1);
      const bar = await container.boundingBox();
      const player = await mini.boundingBox();
      if (mobile) {
        const nav = container.getByRole('navigation', { name: 'Mobile navigation' });
        assert.ok(await nav.getByRole('link', { name: 'Home', exact: true }).locator('svg.sig').isVisible());
        const links = await nav.boundingBox();
        for (const setting of ['motion', 'theme']) {
          const box = await container.locator(`.drawer-preferences [data-${setting}-toggle]`).boundingBox();
          assert.ok(box && links.y + links.height <= box.y && box.y + box.height <= player.y, `${setting} fits between navigation and player`);
        }
      }
      assert.ok(player.x >= bar.x && player.x + player.width <= bar.x + bar.width);
      if (!mobile) assert.ok(player.y >= bar.y && player.y + player.height <= bar.y + bar.height);
      const meter = await mini.getByRole('img', { name: /stereo playback peak meter/i }).boundingBox();
      assert.ok(meter && meter.width > 0 && meter.height > 0, 'stereo meter is visible');
      for (const button of await mini.getByRole('button').all()) {
        const box = await button.boundingBox();
        if (mobile) {
          assert.ok(meter.y + meter.height <= box.y, 'meter sits above controls');
        } else {
          assert.ok(box.x + box.width <= meter.x + 1, 'meter sits right of controls');
          assert.ok(box.y < meter.y + meter.height && meter.y < box.y + box.height, 'meter shares the controls row');
        }
      }
    };
    assert.ok(await mini.isHidden(), 'mobile player is hidden while the drawer is closed');
    await menu.click();
    await assertPlayerLayout(true);
    await page.keyboard.press('Escape');
    await mini.waitFor({ state: 'hidden' });
    assert.ok(await menu.evaluate(el => el === document.activeElement));
    await waitForTrack(selected);
    await menu.press('Enter');
    await assertPlayerLayout(true);
    assert.ok(await audio.evaluate((el, original) => el === original, originalAudio));
    await waitForTrack(selected);
    const key = name => mini.getByRole('button', { name, exact: true });
    for (const name of ['Previous track', 'Play', 'Pause', 'Stop', 'Next track']) {
      assert.ok(await key(name).isVisible(), `${name} should be visible`);
      assert.ok(await key(name).evaluate(el => el instanceof HTMLButtonElement), `${name} should be a native button`);
    }
    await key('Previous track').click();
    await waitForTrack(firstSrc);
    await key('Stop').click();
    assert.deepEqual(await audio.evaluate(el => [el.paused, el.currentTime]), [true, 0]);
    await key('Play').click();
    await waitForTrack(firstSrc);
    await key('Next track').click();
    await waitForTrack(selected);

    await page.setViewportSize({ width: 1440, height: 900 });
    await assertPlayerLayout(false);
    await page.locator('#site-nav').waitFor({ state: 'hidden' });
    await waitForTrack(selected);
    const waitForLevels = playing => page.waitForFunction(playing => {
      const banks = document.querySelectorAll('[data-mini-player] [data-meter-bank]');
      return banks.length === 2 && [...banks].every(bank => {
        const match = getComputedStyle(bank).clipPath.match(/^inset\(0px ([\d.]+)%/);
        return match && (playing ? Number(match[1]) < 100 : Number(match[1]) === 100);
      });
    }, playing);
    await waitForLevels(true);
    await key('Pause').click();
    await waitForLevels(false);
    await key('Play').click();
    await waitForTrack(selected);

    await page.setViewportSize({ width: 320, height: 740 });
    await page.locator('#site-nav [data-mini-player]').waitFor({ state: 'attached' });
    assert.ok(await mini.isHidden());
    await menu.click();
    await assertPlayerLayout(true);
    await waitForTrack(selected);
    await key('Pause').click();
    const position = await audio.evaluate(el => el.currentTime);
    assert.ok(position > 0 && await audio.evaluate(el => el.paused));

    await page.keyboard.press('Escape');
    await page.goBack();
    await page.waitForURL(`${origin}/`);
    await page.locator('.home-intro').waitFor();
    await page.locator('#site-nav [data-mini-player]').waitFor({ state: 'attached' });
    assert.ok(await mini.isHidden());
    await menu.click();
    await play.waitFor({ state: 'visible' });
    assert.ok(await audio.evaluate((el, original) => el === original, originalAudio));
    assert.deepEqual(await audio.evaluate(el => [new URL(el.currentSrc).pathname, el.paused, el.currentTime]),
      [selected, true, position]);
    assert.equal(await mini.locator('.lcd .track-title').textContent(), secondTitle);
    assert.equal(await mini.locator('.lcd [data-track]').textContent(), '02');
    assert.equal(await mini.locator('.lcd [data-mode]').textContent(), 'PAUSE');
  } finally {
    await page.close();
  }

  const fallback = await browser.newPage({ javaScriptEnabled: false });
  try {
    await fallback.goto(`${origin}/`);
    const playlist = fallback.locator('main noscript');
    assert.ok(await fallback.locator('[data-mini-player]').isHidden());
    assert.ok(await playlist.locator('audio[controls][src="/audio/audio-journal/Nov-20-2026.mp3"]').isVisible());
    assert.ok(await playlist.locator('a[href="/audio/audio-journal/Nov-20-2026.mp3"]').isVisible());
    for (const day of [20, 25, 26]) {
      const path = `/blog/music-journal-nov-${day}-2026/`;
      const mp3 = `/audio/audio-journal/Nov-${day}-2026.mp3`;
      await fallback.goto(`${origin}${path}`);
      const canonical = await fallback.locator('link[rel="canonical"]').getAttribute('href');
      assert.equal(new URL(canonical).pathname, path);
      const deck = fallback.locator('.post-body music-deck');
      const audio = deck.locator('audio[controls]');
      assert.ok(await audio.isVisible());
      assert.equal(await audio.getAttribute('src'), mp3);
      assert.ok(await deck.locator(`[data-fallback] a[download][href="${mp3}"]`).isVisible());
    }
  } finally {
    await fallback.close();
  }
});

test('cassette Stop rewinds and releases the keys without latching itself', async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
  try {
    await page.goto(`${origin}/music/watery-grave-ep/#tape-deck`);
    const deck = page.locator('music-deck');
    await deck.getByRole('button', { name: 'Load Secret Passage Way' }).click();
    assert.equal(await deck.locator('[data-title]').innerText(), 'Secret Passage Way');
    assert.match(await deck.locator('[data-download]').getAttribute('href'), /03-secret-passage-way\.mp3$/);
    const play = deck.locator('[data-play]');
    const stop = deck.locator('[data-stop]');
    const position = key => key.evaluate(el => getComputedStyle(el).transform);
    await play.click();
    await page.waitForFunction(() => document.querySelector('music-deck audio').currentTime > 0);
    assert.notEqual(await position(play), 'none');
    await stop.focus();
    await stop.press('Space');
    await page.waitForFunction(() => document.querySelector('music-deck').dataset.state === 'stopped');
    assert.deepEqual(await deck.locator('audio').evaluate(el => [el.paused, el.currentTime]), [true, 0]);
    assert.equal(await position(play), 'none');
    assert.equal(await position(stop), 'none');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  } finally {
    await page.close();
  }
});

test('cassette keys play local sounds except when latched or muted', async () => {
  const page = await browser.newPage({ acceptDownloads: true });
  try {
    await page.addInitScript(() => {
      window.transportSamples = [];
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args) {
        const [, offset] = args;
        if (offset > 0) window.transportSamples.push({ offset, rate: this.playbackRate });
        return start.apply(this, args);
      };
    });
    const sprite = page.waitForResponse(response => response.url() === `${origin}/audio/transport/iidx.mp3`);
    await page.goto(`${origin}/music/watery-grave-ep/#tape-deck`);
    assert.equal((await sprite).ok(), true);
    const deck = page.locator('music-deck');
    const play = deck.getByRole('button', { name: 'Play', exact: true });
    const pause = deck.getByRole('button', { name: 'Pause' });
    const mute = deck.getByRole('button', { name: 'Mute' });
    const stop = deck.getByRole('button', { name: 'Stop' });
    const download = deck.getByRole('link', { name: /^Download .* \(MP3\)$/ });
    const waitForState = state => page.waitForFunction(state => document.querySelector('music-deck').dataset.state === state, state);
    const waitForSamples = count => page.waitForFunction(count => window.transportSamples.length >= count, count);

    await play.hover();
    await page.mouse.down();
    await waitForSamples(1);
    assert.deepEqual(await page.evaluate(() => window.transportSamples.map(sample => sample.offset % 1)), [0]);
    await page.mouse.up();
    await waitForSamples(2);
    await waitForState('playing');
    await play.click();
    await play.press('Enter');

    await pause.press('Space');
    await waitForSamples(4);
    await waitForState('paused');
    await pause.click();
    await pause.press('Space');

    await mute.click();
    await waitForSamples(6);
    await play.click();
    await stop.press('Enter');
    await Promise.all([page.waitForEvent('download'), download.click()]);

    await mute.press('Enter');
    await waitForSamples(8);
    await deck.getByRole('button', { name: 'Load Secret Passage Way' }).click();
    const [file] = await Promise.all([page.waitForEvent('download'), download.click()]);
    assert.equal(file.suggestedFilename(), '03-secret-passage-way.mp3');
    await waitForSamples(10);
    await stop.click();
    await waitForSamples(12);

    const samples = await page.evaluate(() => window.transportSamples.map(({ offset, rate }) => [offset, rate.value]));
    assert.deepEqual(samples.map(([offset]) => Math.round(offset * 1000) % 1000), Array.from({ length: 6 }, () => [0, 200]).flat());
    assert.ok(samples.every(([offset, rate]) => offset >= 1 && offset <= 4.2 && rate >= 0.899 && rate <= 1.101));
  } finally {
    await page.close();
  }
});

test('blog images scale to the post width without overflowing', async () => {
  const page = await browser.newPage();
  try {
    for (const width of [1564, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(`${origin}/blog/how-to-mute-password-managers-on-internal-email-fields/`);
      const { bodyWidth, imageWidth, imageHeight, naturalWidth, naturalHeight } = await page
        .locator('.post-body img').evaluate(async image => {
          await image.decode();
          const { width, height } = image.getBoundingClientRect();
          return {
            bodyWidth: image.closest('.post-body').getBoundingClientRect().width,
            imageWidth: width,
            imageHeight: height,
            naturalWidth: image.naturalWidth,
            naturalHeight: image.naturalHeight,
          };
        });
      assert.ok(Math.abs(imageWidth - Math.min(bodyWidth, naturalWidth)) < 1,
        `at ${width}px: image is ${imageWidth}px wide in a ${bodyWidth}px post`);
      assert.ok(Math.abs(imageHeight - imageWidth * naturalHeight / naturalWidth) < 1,
        `at ${width}px: image should retain its aspect ratio`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    }
  } finally {
    await page.close();
  }
});

test('content row image shortcuts are separate links revealed by hover or keyboard focus', async () => {
  const page = await browser.newPage();
  try {
    await page.goto(`${origin}/music/`);
    const card = page.locator('a[href="/music/hbo"]');
    const shortcut = page.getByRole('link', { name: 'Open external link for HBO (opens in a new tab)', exact: true });
    const opacity = () => shortcut.evaluate(link => getComputedStyle(link).opacity);
    assert.equal(await opacity(), '0');
    assert.equal(await card.locator('.content-title').evaluate(title => getComputedStyle(title).textAlign), 'center');
    assert.equal(await page.getByRole('link', { name: 'Open external link for Family (Japanese Edition) (opens in a new tab)', exact: true }).count(), 0);

    const image = card.locator('img');
    await image.hover();
    assert.equal(await opacity(), '1');
    const artwork = await image.boundingBox();
    const button = await shortcut.boundingBox();
    assert.equal(button.width, button.height);
    assert.ok(button.x > artwork.x + artwork.width / 2 && button.x + button.width <= artwork.x + artwork.width);
    assert.ok(button.y > artwork.y + artwork.height / 2 && button.y + button.height <= artwork.y + artwork.height);

    await page.mouse.move(0, 0);
    await card.focus();
    await page.keyboard.press('Tab');
    assert.equal(await shortcut.evaluate(link => link === document.activeElement), true);
    assert.equal(await opacity(), '1');
    const destination = 'https://thinkaboutlife.bandcamp.com/track/hbo';
    await page.context().route(destination, route => route.fulfill({ body: 'External destination' }));
    const [newTab] = await Promise.all([
      page.context().waitForEvent('page', { timeout: 5000 }),
      page.keyboard.press('Enter'),
    ]);
    await newTab.waitForURL(destination);
    assert.equal(await newTab.evaluate(() => window.opener), null);
    assert.equal(page.url(), `${origin}/music/`);
  } finally {
    await page.close();
  }
});

test('content rows reveal batches of 14 and preserve keyboard access', async () => {
  const page = await browser.newPage();
  try {
    for (const width of [1280, 375]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${origin}/radio/`);
      const row = page.locator('.content-row').filter({ has: page.getByRole('heading', { name: 'on FSR.live', exact: true }) });
      const button = row.getByRole('button', { name: 'Load more on FSR.live items' });
      await button.waitFor({ state: 'visible' });
      const total = await row.locator('li').count();
      assert.ok(total > 14);
      assert.equal(await row.locator('li:visible').count(), 14);
      let visible = 14;
      while (visible < total) {
        await button.focus();
        await page.keyboard.press('Enter');
        assert.equal(await row.locator('li').nth(visible).locator(':scope > a').evaluate(link => link === document.activeElement), true);
        visible = Math.min(visible + 14, total);
        assert.equal(await row.locator('li:visible').count(), visible);
      }
      assert.equal(await button.isVisible(), false);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      assert.equal(await page.locator('.content-row').first().getByRole('button').count(), 0);
    }
  } finally {
    await page.close();
  }
});

test('content rows keep every card accessible without JavaScript', async () => {
  const page = await browser.newPage({ javaScriptEnabled: false });
  try {
    await page.goto(`${origin}/radio/`);
    const row = page.locator('.content-row').filter({ has: page.getByRole('heading', { name: 'on FSR.live', exact: true }) });
    assert.ok(await row.locator('li').count() > 14);
    assert.equal(await row.locator('li:visible').count(), await row.locator('li').count());
    assert.equal(await row.getByRole('button', { includeHidden: true }).isVisible(), false);
  } finally {
    await page.close();
  }
});
