import type { TransitionBeforePreparationEvent } from 'astro:transitions/client';

let finishCurrent: (() => void) | undefined;

document.addEventListener('astro:before-preparation', (event: TransitionBeforePreparationEvent) => {
  finishCurrent?.();
  if (event.defaultPrevented || event.signal.aborted) return;

  const root = document.documentElement;
  const status = document.querySelector('#navigation-status span');
  if (status) status.textContent = 'Loading page…';
  // Don't flash the bar and progress cursor for a fast swap.
  const showProgress = window.setTimeout(() => root.setAttribute('data-navigation-loading', ''), 200);

  const finish = () => {
    window.clearTimeout(showProgress);
    event.signal.removeEventListener('abort', finish);
    // An older request may finish after a newer navigation has started.
    if (finishCurrent !== finish) return;
    root.removeAttribute('data-navigation-loading');
    if (status) status.textContent = '';
    finishCurrent = undefined;
  };
  finishCurrent = finish;
  event.signal.addEventListener('abort', finish, { once: true });

  // Wrapping the loader also clears failed requests, where after-preparation
  // may not fire. Clear before the outgoing view-transition snapshot is taken.
  const loader = event.loader;
  event.loader = async () => {
    try {
      await loader();
    } finally {
      finish();
    }
  };

  // A later listener can cancel preparation, so the loader never runs.
  queueMicrotask(() => {
    if (event.defaultPrevented) finish();
  });
});

// Hide pending images before the incoming page paints, without forcing lazy loads.
document.addEventListener('astro:after-swap', () => {
  for (const image of document.images) {
    if (image.complete) continue;

    image.dataset.imageState = 'pending';
    image.addEventListener('load', () => {
      image.dataset.imageState = 'ready';
    }, { once: true });
    image.addEventListener('error', () => {
      // Let the browser show the alt text on failure.
      delete image.dataset.imageState;
    }, { once: true });
  }
});

// Don't restore a pending indicator when returning from the back/forward cache.
window.addEventListener('pagehide', () => finishCurrent?.());
window.addEventListener('pageshow', (event) => {
  if (event.persisted) finishCurrent?.();
});
