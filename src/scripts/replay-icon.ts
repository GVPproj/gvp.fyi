export async function replayIcon(button: HTMLButtonElement) {
  if (document.documentElement.dataset.motion !== 'on' || button.hasAttribute('data-boop')) return;
  button.setAttribute('data-boop', '');
  // The wave drift loops forever; only wait for the splash itself.
  const accents = button.getAnimations({ subtree: true }).filter(a => a.effect?.getComputedTiming().iterations !== Infinity);
  await Promise.allSettled(accents.map(a => a.finished));
  button.removeAttribute('data-boop');
}
