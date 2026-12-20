import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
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
    server = await workspace.serve();
    origin = server.origin;
  }
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await server?.close();
  await workspace?.cleanup();
});

async function newPage(t, options) {
  const page = await browser.newPage(options);
  t.after(() => page.close());
  return page;
}

test('Homepage rows shrink to their captions when the cards reflow', async t => {
  const page = await newPage(t, { viewport: { width: 768, height: 800 } });
  await page.goto(`${origin}/`);
  const row = page.locator('.home-latest section').first();
  await page.evaluate(() => document.fonts.ready);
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
});

test('Themed cursors preserve interaction states and native fallbacks', async t => {
  const page = await newPage(t, { viewport: desktopViewport, colorScheme: 'dark' });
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

  const touch = await newPage(t, { isMobile: true, hasTouch: true });
  await touch.goto(`${origin}/`);
  assert.equal(await touch.locator('body').evaluate(element => getComputedStyle(element).cursor), 'default');
  assert.equal(await touch.locator('a[href]').first().evaluate(element => getComputedStyle(element).cursor), 'pointer');
});

test('The theme toggle follows system preference until overridden and remembers the choice', async t => {
  const page = await newPage(t, { viewport: desktopViewport, colorScheme: 'light', reducedMotion: 'reduce' });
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
});

test('motion follows the system until toggled, then stays off across navigation and reload', async t => {
  const page = await newPage(t, { viewport: desktopViewport, reducedMotion: 'reduce' });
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
});

test('the hovered destination stays filled as the active highlight slides into it', async t => {
  const page = await newPage(t, { viewport: desktopViewport, reducedMotion: 'no-preference' });
  await page.goto(`${origin}/`);
  const link = page.locator('.desktop').getByRole('link', { name: 'Radio', exact: true });
  await link.hover();
  const hovered = await link.evaluate(link => getComputedStyle(link).backgroundColor);
  await page.evaluate(() => document.addEventListener('astro:after-swap', () => {
    const row = document.querySelector('.nav-row');
    window.arrivalColors = [
      getComputedStyle(row.querySelector('.desktop .current')).backgroundColor,
      getComputedStyle(row, '::before').backgroundColor,
    ];
  }, { once: true }));
  await link.click();
  await page.waitForURL('**/radio/');
  assert.deepEqual(await page.evaluate(() => window.arrivalColors), [hovered, hovered]);
});

test('motion-off navigation keeps the clicked link highlighted through the outgoing snapshot', async t => {
  const page = await newPage(t, { viewport: desktopViewport, reducedMotion: 'reduce' });
  await page.goto(`${origin}/`);
  const link = page.locator('.desktop').getByRole('link', { name: 'Radio', exact: true });
  await link.hover();
  const box = await link.boundingBox();
  const hovered = await link.evaluate(link => {
    const background = () => getComputedStyle(link).backgroundColor;
    document.addEventListener('astro:before-swap', () => { window.outgoingHighlight = background(); }, { once: true });
    return background();
  });
  await link.click();
  await page.waitForURL('**/radio/');
  assert.deepEqual(await link.boundingBox(), box);
  assert.equal(await page.evaluate(() => window.outgoingHighlight), hovered);
  assert.equal(await link.evaluate(link => getComputedStyle(link).backgroundColor), hovered);
});

test('the loading bar waits for a slow navigation and clears at the swap', async t => {
  const page = await newPage(t, { viewport: desktopViewport, reducedMotion: 'reduce' });
  await page.goto(`${origin}/`);
  const pending = page.locator('html[data-navigation-loading]');
  await page.evaluate(() => document.addEventListener('astro:before-preparation', () => {
    window.loadingAtClick = document.documentElement.hasAttribute('data-navigation-loading');
  }, { once: true }));
  const { promise: request, resolve } = Promise.withResolvers();
  await page.route(`${origin}/radio/`, resolve);
  await page.locator('.desktop').getByRole('link', { name: 'Radio', exact: true }).click();
  const route = await request;
  await pending.waitFor({ timeout: 3000 });
  await route.continue();
  await page.waitForURL('**/radio/');
  assert.equal(await page.evaluate(() => window.loadingAtClick), false);
  assert.equal(await pending.count(), 0);
});

test('collection headings align with the first card row at the swap, before page scripts run', async t => {
  const page = await newPage(t, { viewport: desktopViewport, reducedMotion: 'reduce' });
  await page.goto(`${origin}/about/`);
  await page.evaluate(() => document.addEventListener('astro:after-swap', () => {
    const center = element => {
      const { top, height } = element.getBoundingClientRect();
      return top + height / 2;
    };
    window.rowCenters = Array.from(document.querySelectorAll('.content-row'), row => [
      center(row.querySelector('.content-row-info')), center(row.querySelector('li')),
    ]);
  }, { once: true }));
  await page.locator('.desktop').getByRole('link', { name: 'Music', exact: true }).click();
  await page.waitForURL(/\/music\/?$/);
  const centers = await page.evaluate(() => window.rowCenters);
  assert.ok(centers.length > 0);
  for (const [heading, card] of centers) assert.equal(heading, card);
});

test('the pinned header spans the viewport while detail articles stay centered', async t => {
  const page = await newPage(t);
  // No external embeds are needed to measure the local layout.
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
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
});

test('music rows stay aligned with the signature and header controls fit the viewport', async t => {
  const page = await newPage(t);
  for (const width of [1921, 1456, 1023, 912, 911, 768, 767, 390]) {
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
    const desktop = width >= 912;
    const preferences = page.locator('.header-preferences');
    const menu = page.getByRole('button', { name: 'Open menu' });
    if (desktop) {
      assert.ok(await menu.isHidden());
      const player = await page.locator('.header-actions [data-mini-player]').boundingBox();
      const nav = await page.locator('nav.desktop').boundingBox();
      assert.ok(signature.x + signature.width <= nav.x);
      assert.ok(nav.x + nav.width + 16 <= player.x, `player clears navigation at ${width}px`);
      const middle = signature.y + signature.height / 2;
      for (const box of [nav, player]) assert.ok(box.y <= middle && middle <= box.y + box.height, `single header row at ${width}px`);
      let right = player.x + player.width;
      for (const setting of ['motion', 'theme']) {
        const box = await preferences.locator(`[data-${setting}-toggle]`).boundingBox();
        assert.ok(box && right <= box.x, `${setting} fits to the right of the player at ${width}px`);
        assert.equal(box.y + box.height / 2, player.y + player.height / 2);
        right = box.x + box.width;
      }
      assert.equal(right, row.right, `preferences inset at ${width}px`);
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
      if (width >= 768) {
        assert.equal(box.x + box.width, row.right, `menu inset at ${width}px`);
      } else {
        const strokeRight = button => button.locator('svg path').first().evaluate(path =>
          path.getBoundingClientRect().right + parseFloat(getComputedStyle(path).strokeWidth) / 2);
        assert.equal(await strokeRight(menu), row.right, `hamburger at ${width}px`);
        await menu.click();
        const close = page.getByRole('button', { name: 'Close menu' });
        assert.equal(await strokeRight(close), row.right, `close icon at ${width}px`);
        await close.click();
      }
      assert.ok(box.y <= signature.y + signature.height / 2 && signature.y + signature.height / 2 <= box.y + box.height);
    }
    for (const box of edges) {
      for (const offset of [box.left - x, box.right - x, box.top - y, box.bottom - y]) {
        assert.ok(Math.abs(offset - Math.round(offset / cell) * cell) < 0.1, `off-grid edge at ${width}px: ${offset}`);
      }
    }
  }
});

test('the header leaves room for larger touch targets before switching to the menu', async t => {
  const page = await newPage(t, { hasTouch: true, viewport: { width: 992, height: 800 } });
  await page.goto(`${origin}/`);
  const header = page.locator('.site-header');
  const nav = await header.locator('nav.desktop').boundingBox();
  const player = await header.locator('.header-actions [data-mini-player]').boundingBox();
  const theme = await header.locator('.header-preferences .theme-toggle').boundingBox();
  assert.ok(nav.x + nav.width + 16 <= player.x);
  const home = await header.locator('.home').boundingBox();
  assert.ok(theme.width >= 44);
  assert.equal(theme.x + theme.width, (await header.boundingBox()).width - home.x);
  await page.setViewportSize({ width: 991, height: 800 });
  await header.getByRole('button', { name: 'Open menu' }).click();
  assert.ok(await header.locator('#site-nav [data-mini-player]').isVisible());
  assert.ok(await header.locator('#site-nav .theme-toggle').isVisible());
});

test('the mobile drawer uses tall rows in portrait and fits the player on short screens', async t => {
  const page = await newPage(t, { hasTouch: true, reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
  await page.goto(`${origin}/`);
  await page.getByRole('button', { name: 'Open menu' }).click();
  const panel = page.locator('.drawer-panel');
  await panel.locator('[data-mini-player]:not([inert])').waitFor();

  for (const [width, height, columns] of [[390, 844, 1], [667, 375, 2], [320, 568, 1]]) {
    await page.setViewportSize({ width, height });
    const links = await panel.getByRole('link').evaluateAll(links => links.map(link => link.getBoundingClientRect().toJSON()));
    assert.ok(links.every(link => link.height >= 44), `tap targets at ${width}px`);
    const rows = new Set(links.slice(1).map(link => link.top)); // Home spans the full row.
    assert.equal(rows.size, Math.ceil((links.length - 1) / columns), `navigation rows at ${width}×${height}`);
    assert.ok(await panel.evaluate(el => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth),
      `the whole drawer fits at ${width}×${height}`);
  }

  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth), 'larger text only requires vertical scrolling');
});

test('footer badges align right on desktop and span the row above copyright on mobile', async t => {
  const page = await newPage(t, { reducedMotion: 'reduce' });
  for (const width of [1332, 1331, 768, 390, 375, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(`${origin}/`);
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
    const gap = rss.x - webrings.x - webrings.width;
    assert.equal(accessibility.x - rss.x - rss.width, gap);
    if (width < 768) {
      assert.equal(webrings.x, leftEdge);
      assert.ok(credit.y >= webrings.y + webrings.height, `copyright below badges at ${width}px`);
    } else {
      assert.ok(credit.x + credit.width < webrings.x && Math.abs(credit.y + credit.height / 2 - webrings.y - webrings.height / 2) < 1,
        `copyright sits to the left of the badges at ${width}px`);
      assert.equal(gap, await links.evaluate(el => parseFloat(getComputedStyle(el).columnGap)));
    }
    assert.equal(rss.y, webrings.y);
    assert.equal(accessibility.y, rss.y);
    const rightEdge = await footer.evaluate(el => el.getBoundingClientRect().right - parseFloat(getComputedStyle(el).paddingRight));
    assert.equal(accessibility.x + accessibility.width, rightEdge, `badge row aligns right at ${width}px`);
  }
});

test('a journal entry controls its own track in the persistent header player', async t => {
  const page = await newPage(t, { viewport: desktopViewport });
  await page.goto(`${origin}/blog/music-journal-nov-25-2026/`);
  const entry = page.locator('.post-body');
  const mini = page.locator('[data-mini-player]');
  const audio = page.locator('#cd-playback audio');
  const play = entry.getByRole('button', { name: 'Play' });
  await play.waitFor();
  assert.equal(await entry.locator('music-deck, audio').count(), 0);
  assert.equal(await audio.getAttribute('src'), null, 'visiting does not load a track');
  await play.click();
  await page.waitForFunction(() => document.querySelector('#cd-playback audio').currentTime > 0);
  assert.equal(await audio.getAttribute('src'), '/audio/audio-journal/Nov-25-2026.mp3');
  assert.equal(await mini.getByRole('status').textContent(), 'Nov 25 2026');
  assert.ok(await entry.getByRole('button', { name: 'Pause' }).isVisible());
  await mini.getByRole('button', { name: 'Pause' }).click();
  await play.waitFor();
  const position = await audio.evaluate(el => el.currentTime);
  await play.press('Space');
  assert.ok(await audio.evaluate((el, position) => !el.paused && el.currentTime >= position, position));
  await mini.getByRole('button', { name: 'Next track' }).click();
  assert.ok(await play.isVisible());
  assert.equal(await entry.locator('[data-time]').textContent(), '0:00');
  assert.equal(await audio.getAttribute('src'), '/audio/audio-journal/Nov-20-2026.mp3');
  await play.click();
  await entry.getByRole('button', { name: 'Pause' }).click();
  await mini.getByRole('button', { name: 'Play', exact: true }).waitFor();
  assert.equal(await audio.getAttribute('src'), '/audio/audio-journal/Nov-25-2026.mp3');
});

test('journal selection animates only with motion enabled, including on narrow screens', async t => {
  const page = await newPage(t);
  for (const [width, reducedMotion] of [[1440, 'no-preference'], [390, 'no-preference'], [320, 'reduce']]) {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ reducedMotion });
    await page.goto(`${origin}/blog/music-journal-nov-26-2026/`);
    const play = page.locator('.post-body').getByRole('button', { name: 'Play' });
    await play.evaluate(button => {
      button.addEventListener('click', () => {
        window.handoff = document.querySelector('.handoff').getAnimations().length;
      }, { once: true });
    });
    await play.click();
    assert.equal(await page.evaluate(() => window.handoff), reducedMotion === 'reduce' ? 0 : 1);
    assert.equal(await page.locator('#cd-playback audio').getAttribute('src'), '/audio/audio-journal/Nov-26-2026.mp3');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  }
});

test('the homepage portrait tracks from a stationary frame and releases outside its range', async t => {
  const page = await newPage(t, { viewport: desktopViewport, reducedMotion: 'no-preference' });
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
});

test('the homepage holds its first-paint layout while the font and player scripts load', async () => {
  for (const width of [390, 768, 912, 1440]) {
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
        page.locator(width < 912 ? '.menu-toggle:visible' : '.header-preferences .theme-toggle').boundingBox(),
      ]);
      const before = await geometry();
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

test('the header player keeps playback across navigation and the switch to the drawer', async t => {
  const page = await newPage(t, { viewport: desktopViewport });
  await page.goto(`${origin}/blog/the-agent-shepherd/`);
  const mini = page.locator('[data-mini-player]');
  const desktopMini = page.locator('.header-actions [data-mini-player]');
  await desktopMini.waitFor({ state: 'visible' });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  assert.equal(await mini.getByRole('button').count(), 3);
  const play = mini.getByRole('button', { name: 'Play', exact: true });
  const pause = mini.getByRole('button', { name: 'Pause', exact: true });
  const toggle = await play.elementHandle();
  assert.ok(await play.locator('.play-icon').isVisible());
  assert.ok(await play.locator('.pause-icon').isHidden());
  await play.press('Space');
  const audio = page.locator('#cd-playback audio');
  await page.waitForFunction(() => document.querySelector('#cd-playback audio').currentTime > 0);
  assert.ok(await pause.evaluate((el, original) => el === original && el === document.activeElement, toggle));
  assert.ok(await pause.locator('.pause-icon').isVisible());
  assert.ok(await pause.locator('.play-icon').isHidden());
  const originalAudio = await audio.elementHandle();
  await page.evaluate(() => document.addEventListener('astro:after-swap', () => {
    window.playerAtSwap = document.querySelector('[data-mini-player] button:enabled').ariaLabel;
  }, { once: true }));

  await page.locator('header a.home').click();
  await page.waitForURL(`${origin}/`);
  await desktopMini.waitFor({ state: 'visible' });
  assert.equal(await mini.count(), 1);
  assert.ok(await audio.evaluate((el, original) => el === original && !el.paused, originalAudio));
  assert.equal(await page.evaluate(() => window.playerAtSwap), 'Pause');
  assert.ok(await pause.isVisible());
  await page.waitForFunction(() => {
    const banks = document.querySelectorAll('[data-mini-player] [data-meter-bank]');
    return banks.length === 2 && [...banks].every(bank => !getComputedStyle(bank).clipPath.includes('100%'));
  });

  await page.setViewportSize({ width: 320, height: 740 });
  await page.getByRole('button', { name: 'Open menu' }).click();
  const mobileMini = page.locator('#site-nav [data-mini-player]');
  await mobileMini.waitFor({ state: 'visible' });
  await pause.click();
  await play.waitFor();
  assert.ok(await audio.evaluate(el => el.paused && el.currentTime > 0));
  assert.ok(await play.locator('.play-icon').isVisible());
  assert.ok(await mobileMini.locator('[data-meter-bank]').evaluateAll(banks =>
    banks.length === 2 && banks.every(bank => getComputedStyle(bank).clipPath.includes('100%'))));
});

test('header nav and player controls show the same unclipped keyboard ring as content links', async () => {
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

test('desktop track info opens on hover or keyboard focus and hides on mouseout after clicks', async t => {
  const page = await newPage(t, { viewport: desktopViewport });
  await page.goto(`${origin}/`);
  const mini = page.locator('.header-actions [data-mini-player]:not([inert])');
  await mini.waitFor();
  const info = mini.locator('.track-info');
  assert.ok(await info.isHidden());
  await mini.hover();
  await info.waitFor({ state: 'visible' });
  assert.equal(await info.evaluate(el => el.offsetTop), await mini.evaluate(el => el.clientHeight));
  const [{ title }] = JSON.parse(await page.locator('#cd-playback').getAttribute('data-tracks'));
  assert.equal(await info.locator('.track-title').textContent(), title);
  assert.equal(await info.locator('[data-track]').textContent(), '01');
  assert.equal(await info.locator('[data-time]').textContent(), '0:00');
  await page.mouse.move(0, 0);
  await info.waitFor({ state: 'hidden' });
  await mini.getByRole('button', { name: 'Play', exact: true }).focus();
  await info.waitFor({ state: 'visible' });
  await page.locator('header a.home').focus();
  await info.waitFor({ state: 'hidden' });

  for (const name of ['Play', 'Pause']) {
    await mini.getByRole('button', { name, exact: true }).click();
    assert.ok(await info.isVisible());
    await page.mouse.move(0, 0);
    assert.ok(await info.isHidden(), `track info stayed open after clicking ${name} and moving away`);
  }
});

test('the nav player keeps keyboard focus reachable across the responsive breakpoint', async t => {
  const page = await newPage(t, { viewport: { width: 911, height: 740 } });
  await page.goto(`${origin}/`);
  const menu = page.getByRole('button', { name: 'Open menu', exact: true });
  const play = page.locator('[data-mini-player]').getByRole('button', { name: 'Play', exact: true });
  const hasFocus = locator => locator.evaluate(element => element === document.activeElement);

  await menu.click();
  await play.waitFor({ state: 'visible' });
  // Let the popover's opening toggle event return focus before moving it to Play.
  await page.locator('.utilities-toggle:focus').waitFor();
  await play.focus();
  const mini = page.locator('[data-mini-player]');
  const original = await mini.elementHandle();
  await page.setViewportSize({ width: 912, height: 740 });
  await page.locator('.header-actions [data-mini-player]:has(+ .header-preferences)').waitFor({ state: 'visible' });
  assert.ok(await hasFocus(play), 'the same transport control keeps focus on desktop');

  assert.ok(await mini.evaluate((el, original) => el === original, original));
  await page.setViewportSize({ width: 911, height: 740 });
  await page.locator('#site-nav .drawer-preferences + [data-mini-player]').waitFor({ state: 'attached' });
  assert.ok(await mini.evaluate((el, original) => el === original, original));
  assert.ok(await hasFocus(menu), 'focus moves to the menu button when the player is hidden');
});

test('the homepage player works after visiting About and returning', async t => {
  const page = await newPage(t, { viewport: { width: 320, height: 740 }, colorScheme: 'dark' });
  await page.goto(`${origin}/`);
  const mini = page.locator('[data-mini-player]');
  const menu = page.getByRole('button', { name: 'Open menu' });
  const visitAbout = async () => {
    await menu.click();
    await page.getByRole('navigation', { name: 'Mobile navigation' }).getByRole('link', { name: 'About', exact: true }).click();
    await page.waitForURL(`${origin}/about/`);
    await page.locator('main .music-bio').waitFor();
  };
  assert.ok(await mini.isHidden());
  await visitAbout();
  assert.ok(await mini.isHidden());
  await page.goBack();
  await page.waitForURL(`${origin}/`);

  const audio = page.locator('#cd-playback audio');
  const originalAudio = await audio.elementHandle();
  const [, { src: selected, title: secondTitle }] =
    JSON.parse(await page.locator('#cd-playback').getAttribute('data-tracks'));
  await menu.click();
  await mini.getByRole('button', { name: 'Next track' }).press('Space');
  assert.equal(await mini.getByRole('status').textContent(), secondTitle);
  const play = mini.getByRole('button', { name: 'Play', exact: true });
  await play.press('Space');
  await page.waitForFunction(path => {
    const audio = document.querySelector('#cd-playback audio');
    return !audio.paused && audio.currentTime > 0 && new URL(audio.currentSrc).pathname === path;
  }, selected);
  await page.keyboard.press('Escape');
  await visitAbout();
  await menu.click();
  await mini.getByRole('button', { name: 'Pause', exact: true }).press('Space');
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
  assert.ok(await mini.locator('.track-info').isVisible());
  assert.equal(await mini.locator('.track-title').textContent(), secondTitle);
  assert.equal(await mini.locator('[data-track]').textContent(), '02');
});

test('journal recordings have playable and downloadable no-JavaScript fallbacks', async t => {
  const fallback = await newPage(t, { javaScriptEnabled: false });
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
    const entry = fallback.locator('.post-body');
    const audio = entry.locator('audio[controls]');
    assert.ok(await audio.isVisible());
    assert.equal(await audio.getAttribute('src'), mp3);
    assert.ok(await entry.locator(`a[download][href="${mp3}"]`).isVisible());
  }
});

test('hosted releases hand their queue to the header until another playlist is selected', async t => {
  const page = await newPage(t, { viewport: desktopViewport });
  await page.goto(`${origin}/music/watery-grave-ep/#tape-deck`);
  const release = page.locator('.music-player');
  const mini = page.locator('[data-mini-player]');
  const audio = page.locator('#cd-playback audio');
  const original = await audio.elementHandle();
  const playlist = mini.locator('[data-playlist-title]');
  const next = mini.getByRole('button', { name: 'Next track' });
  assert.equal(await playlist.textContent(), 'Music Journal');
  await release.getByRole('button', { name: 'Play Secret Passage Way' }).click();
  await page.waitForFunction(() => document.querySelector('#cd-playback audio').currentTime > 0);
  assert.equal(await playlist.textContent(), 'Watery Grave EP');
  assert.equal(await mini.locator('[data-track]').textContent(), '03');
  assert.equal(await audio.getAttribute('src'), '/audio/watery-grave/03-secret-passage-way.mp3');
  await next.click();
  assert.ok(await release.getByRole('button', { name: 'Pause Eschatology' }).isVisible());
  assert.equal(await release.locator('[data-action=pause]').count(), 1);
  await page.locator('.desktop a[href="/blog"]').click();
  await page.locator('a[href="/blog/music-journal-nov-25-2026/"]').click();
  const journal = page.locator('.post-body').getByRole('button', { name: 'Play' });
  await journal.waitFor();
  assert.ok(await audio.evaluate((el, original) => el === original && !el.paused, original));
  assert.equal(await playlist.textContent(), 'Watery Grave EP');
  await next.click();
  assert.equal(await mini.getByRole('status').textContent(), 'Sacred Flowers');
  assert.ok(await next.isDisabled());
  await journal.click();
  assert.equal(await playlist.textContent(), 'Music Journal');
  assert.equal(await mini.locator('[data-track]').textContent(), '02');
  await next.click();
  assert.equal(await audio.getAttribute('src'), '/audio/audio-journal/Nov-20-2026.mp3');
});

test('hovering a playing track keeps its controls aligned as the timer changes width', async t => {
  const page = await newPage(t, { viewport: desktopViewport });
  await page.goto(`${origin}/music/watery-grave-ep/#tape-deck`);
  const row = page.locator('.music-player li').filter({ hasText: 'Forgiven' });
  await row.getByRole('button', { name: 'Play Forgiven' }).click();
  await page.mouse.move(0, 0);
  await row.getByRole('button', { name: 'Pause Forgiven' }).hover();
  const positions = await row.evaluate(row => {
    const timer = row.querySelector('[data-time]');
    // Include a longer timestamp so even fallback fonts with equal-width digits exercise the layout.
    return ['0:00', '1:16', '10:00'].map(value => {
      timer.textContent = value;
      return [...row.querySelectorAll('button, .meter, a')].map(el => el.getBoundingClientRect().x);
    });
  });
  assert.deepEqual(positions[1], positions[0]);
  assert.deepEqual(positions[2], positions[0]);
});

test('hosted tracks support keyboard playback and individual downloads on narrow screens', async t => {
  const page = await newPage(t, { viewport: { width: 320, height: 740 }, acceptDownloads: true });
  await page.goto(`${origin}/music/watery-grave-ep/`);
  const release = page.locator('.music-player');
  await release.getByRole('button', { name: 'Play Forgiven' }).press('Space');
  await release.getByRole('button', { name: 'Pause Forgiven' }).press('Enter');
  const download = release.getByRole('link', { name: 'Download MP3: Secret Passage Way' });
  const [file] = await Promise.all([page.waitForEvent('download'), download.click()]);
  assert.equal(file.suggestedFilename(), '03-secret-passage-way.mp3');
  assert.equal(await page.locator('#cd-playback audio').getAttribute('src'), '/audio/watery-grave/02-forgiven.mp3');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
});

test('blog images scale to the post width without overflowing', async t => {
  const page = await newPage(t);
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
});

test('content row image shortcuts are separate links revealed by hover or keyboard focus', async t => {
  const page = await newPage(t);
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
});

test('content rows reveal batches of 14 and preserve keyboard access', async t => {
  const page = await newPage(t);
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
});

test('content rows keep every card accessible without JavaScript', async t => {
  const page = await newPage(t, { javaScriptEnabled: false });
  await page.goto(`${origin}/radio/`);
  const row = page.locator('.content-row').filter({ has: page.getByRole('heading', { name: 'on FSR.live', exact: true }) });
  assert.ok(await row.locator('li').count() > 14);
  assert.equal(await row.locator('li:visible').count(), await row.locator('li').count());
  assert.equal(await row.getByRole('button', { includeHidden: true }).isVisible(), false);
});
