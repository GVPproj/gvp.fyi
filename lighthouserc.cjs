const { chromium } = require('playwright-core');

module.exports = {
  ci: {
    collect: {
      staticDistDir: './dist',
      url: ['/', '/blog/the-animated-face/', '/radio/'],
      chromePath: process.env.CHROME_PATH || chromium.executablePath(),
      numberOfRuns: 1,
    },
    assert: {
      assertions: {
        'categories:accessibility': ['warn', { minScore: 1 }],
      },
    },
    upload: {
      target: 'filesystem',
      outputDir: '.lighthouseci/reports',
    },
  },
};
