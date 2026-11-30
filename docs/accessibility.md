# Accessibility checks

After `pnpm install`, install the browser once with `pnpm exec playwright-core install chromium`. On Linux, add `--with-deps` if system libraries are missing.

```sh
pnpm build
pnpm test:a11y
pnpm lighthouse
```

- **axe-core** checks representative built pages for automated WCAG 2.2 AA violations and fails on any it finds. The scan covers first-party content in the initial desktop view, not third-party embeds or every interactive state. Update the route list in `scripts/test-a11y.mjs` when a sampled route moves.
- **Lighthouse CI** runs mobile audits on three pages, warns if the accessibility score is below 100, and saves reports to `.lighthouseci/reports/`. GitHub Actions attaches those reports to the workflow run. To use a different Chrome binary for Lighthouse locally, set `CHROME_PATH`.

Husky runs the build and axe check before pushing; GitHub Actions runs both axe and Lighthouse on pushes and pull requests. These checks complement, but don't replace, manual keyboard and screen-reader testing.

`pnpm build` fills in the circles at the bottom of `/accessibility/` with mobile Lighthouse scores and the desktop axe violation count from the homepage it just built. Build and deploy environments need Chromium installed before running `pnpm build`. Use `CHROME_PATH` to point it at an existing Chrome binary. The dev server and plain `astro build` leave the circles unmeasured. Core Web Vitals stay unmeasured because the build has no real-user data.
