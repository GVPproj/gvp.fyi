import { setPath, wireUp, press, release } from 'button-sounds';
import { stereoMeter } from './stereo-meter';

type Track = { title: string; src: string };
type Player = ReturnType<typeof createPlayback>;

let playback: Player | undefined;
let bindings: AbortController | undefined;

document.addEventListener('astro:page-load', () => {
  const host = document.querySelector<HTMLElement>('#cd-playback');
  const mini = document.querySelector<HTMLElement>('[data-mini-player]');
  if (!host || !mini) return;
  const tracks: Track[] = JSON.parse(host.dataset.tracks ?? '[]');
  if (!tracks.length) return;

  const player = playback ??= createPlayback(host, tracks);
  bindings?.abort();
  bindings = new AbortController();
  const { signal } = bindings;
  const deck = document.querySelector<HTMLElement>('.cd-player');
  const variant = new URLSearchParams(location.search).get('variant');
  const hideRack = import.meta.env.DEV && (variant === 'header' || variant === 'pixel');

  mountMini(mini, player, signal);
  if (deck) {
    deck.hidden = hideRack;
    if (!hideRack) mountRack(deck, player, signal);
  }
  player.setBanks([mini, ...(deck && !hideRack ? [deck] : [])].map(root =>
    [...root.querySelectorAll<SVGGElement>('[data-meter-bank]')]));
});

document.addEventListener('astro:before-swap', () => {
  bindings?.abort();
  playback?.setBanks([]);
});

function createPlayback(host: HTMLElement, tracks: Track[]) {
  const audio = host.querySelector('audio')!;
  const meter = stereoMeter(audio);
  let index = 0;
  let failed = false;

  function snapshot() {
    return {
      index, count: tracks.length, title: tracks[index].title, seconds: Math.floor(audio.currentTime),
      mode: failed || audio.error ? 'ERR' : !audio.paused ? 'PLAY' : audio.currentTime ? 'PAUSE' : 'STOP',
    };
  }
  function play() {
    failed = false;
    if (!audio.hasAttribute('src') || audio.error) audio.src = tracks[index].src;
    meter.activate();
    audio.play().catch(error => {
      if (error.name !== 'AbortError') { failed = true; audio.dispatchEvent(new Event('cd-change')); }
    });
    audio.dispatchEvent(new Event('cd-change'));
  }
  function skip(offset: number, resume = !audio.paused) {
    if (!tracks[index + offset]) return;
    index += offset;
    failed = false;
    audio.src = tracks[index].src;
    audio.load();
    if (resume) play();
    else audio.dispatchEvent(new Event('cd-change'));
  }
  function pause() { audio.pause(); }
  function stop() { pause(); audio.currentTime = 0; audio.dispatchEvent(new Event('cd-change')); }
  function observe(render: () => void, signal: AbortSignal) {
    for (const event of ['timeupdate', 'play', 'pause', 'error', 'cd-change']) {
      audio.addEventListener(event, render, { signal });
    }
    render();
  }
  audio.addEventListener('ended', () => index + 1 < tracks.length ? skip(1, true) : stop());
  // Play only one deck at a time, including cassettes on other pages.
  document.addEventListener('play', event => {
    if (event.target === audio) document.querySelectorAll<HTMLAudioElement>('music-deck audio').forEach(other => other.pause());
    else if (event.target instanceof HTMLAudioElement && event.target.closest('music-deck, .cd-player')) pause();
  }, { capture: true });

  return { snapshot, observe, play, pause, stop, skip, setBanks: meter.setBanks };
}

function mountMini(mini: HTMLElement, player: Player, signal: AbortSignal) {
  const title = mini.querySelector('[data-mini-title]')!;
  bindTransport(mini, player, signal);
  player.observe(() => {
    const track = player.snapshot();
    const text = track.mode === 'ERR' ? 'Unable to play CD' : track.title;
    if (title.textContent !== text) title.textContent = text;
  }, signal);
  mini.hidden = false;
}

function mountRack(deck: HTMLElement, player: Player, signal: AbortSignal) {
  const face = deck.querySelector<HTMLElement>('[data-face]')!;
  const trackNumber = deck.querySelector('[data-track]')!;
  const trackTitle = deck.querySelector('.track-title')!;
  const mode = deck.querySelector('[data-mode]')!;
  const time = deck.querySelector('[data-time]')!;
  player.observe(() => {
    const track = player.snapshot();
    trackNumber.textContent = String(track.index + 1).padStart(2, '0');
    if (trackTitle.textContent !== track.title) trackTitle.textContent = track.title;
    mode.textContent = track.mode;
    time.textContent = `${Math.floor(track.seconds / 60)}:${String(track.seconds % 60).padStart(2, '0')}`;
  }, signal);

  bindTransport(deck, player, signal);
  deck.querySelector<HTMLElement>('[data-fallback]')!.hidden = true;
  face.hidden = false;
}

function bindTransport(root: HTMLElement, player: Player, signal: AbortSignal) {
  const previous = root.querySelector<HTMLButtonElement>('[data-action=previous]')!;
  const next = root.querySelector<HTMLButtonElement>('[data-action=next]')!;
  player.observe(() => {
    const { index, count } = player.snapshot();
    previous.disabled = index === 0;
    next.disabled = index === count - 1;
  }, signal);
  setPath('/audio/transport');
  const preset = 'uhk-soft';
  const opts = { volume: 0.5, lofi: false, pitchVariation: 0.1 };
  root.querySelectorAll<HTMLButtonElement>('[data-action]').forEach(button => {
    const remove = wireUp(button, preset, opts);
    signal.addEventListener('abort', remove, { once: true });
    button.addEventListener('click', event => {
      if (!event.detail) {
        const soundOpts = { ...opts, playbackRate: 1 + (Math.random()*2 - 1)*opts.pitchVariation };
        press(preset, soundOpts);
        setTimeout(() => { if (!signal.aborted) release(preset, soundOpts); }, 90);
      }
      switch (button.dataset.action) {
        case 'play': player.play(); break;
        case 'pause': player.pause(); break;
        case 'stop': player.stop(); break;
        case 'previous': player.skip(-1); break;
        case 'next': player.skip(1); break;
      }
    }, { signal });
  });
}
