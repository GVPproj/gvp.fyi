import { setPath, wireUp, press, release } from 'button-sounds';
import { replayIcon } from '../../scripts/replay-icon';
import { stereoMeter } from './stereo-meter';

type Track = { title: string; src: string };
type Player = ReturnType<typeof createPlayback>;

let playback: Player | undefined;
let bindings: AbortController | undefined;

function mountPlayer() {
  const host = document.querySelector<HTMLElement>('#cd-playback');
  const mini = document.querySelector<HTMLElement>('[data-mini-player]');
  if (!host || !mini) return;
  const tracks: Track[] = JSON.parse(host.dataset.tracks ?? '[]');
  if (!tracks.length) return;

  const player = playback ??= createPlayback(host, tracks);
  bindings?.abort();
  bindings = new AbortController();
  const { signal } = bindings;
  mountMini(mini, player, signal);
  player.setBanks([[...mini.querySelectorAll<SVGGElement>('[data-meter-bank]')]]);
}

// Restore the transport before the incoming snapshot, not after page scripts load.
mountPlayer();
document.addEventListener('astro:after-swap', mountPlayer);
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
    const error = failed || audio.error;
    return {
      index, count: tracks.length, seconds: Math.floor(audio.currentTime),
      title: error ? 'Unable to play track' : tracks[index].title,
      playing: !error && !audio.paused,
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
    else if (event.target instanceof HTMLAudioElement && event.target.closest('music-deck')) pause();
  }, { capture: true });

  return { snapshot, observe, play, pause, skip, setBanks: meter.setBanks };
}

function mountMini(mini: HTMLElement, player: Player, signal: AbortSignal) {
  const title = mini.querySelector('[data-mini-title]')!;
  const trackNumber = mini.querySelector('[data-track]')!;
  const trackTitle = mini.querySelector('.track-title')!;
  const time = mini.querySelector('[data-time]')!;
  bindTransport(mini, player, signal);
  player.observe(() => {
    const track = player.snapshot();
    if (title.textContent !== track.title) title.textContent = track.title;
    trackNumber.textContent = String(track.index + 1).padStart(2, '0');
    if (trackTitle.textContent !== track.title) trackTitle.textContent = track.title;
    time.textContent = `${Math.floor(track.seconds / 60)}:${String(track.seconds % 60).padStart(2, '0')}`;
  }, signal);
  mini.inert = false;
}

function bindTransport(root: HTMLElement, player: Player, signal: AbortSignal) {
  const previous = root.querySelector<HTMLButtonElement>('[data-action=previous]')!;
  const toggle = root.querySelector<HTMLButtonElement>('[data-action=play], [data-action=pause]')!;
  const next = root.querySelector<HTMLButtonElement>('[data-action=next]')!;
  player.observe(() => {
    const { index, count, playing } = player.snapshot();
    previous.disabled = index === 0;
    next.disabled = index === count - 1;
    const action = playing ? 'pause' : 'play';
    if (toggle.dataset.action !== action) {
      // A hover belongs to the outgoing icon, not its replacement.
      toggle.removeAttribute('data-boop');
      toggle.dataset.action = action;
      toggle.ariaLabel = toggle.title = playing ? 'Pause' : 'Play';
    }
  }, signal);
  setPath('/audio/transport');
  const preset = 'uhk-soft';
  const opts = { volume: 0.5, lofi: false, pitchVariation: 0.1 };
  root.querySelectorAll<HTMLButtonElement>('[data-action]').forEach(button => {
    const remove = wireUp(button, preset, opts);
    signal.addEventListener('abort', remove, { once: true });
    button.addEventListener('pointerenter', event => {
      if (event.pointerType === 'mouse' && !button.disabled) replayIcon(button);
    }, { signal });
    button.addEventListener('click', event => {
      if (!event.detail) {
        const soundOpts = { ...opts, playbackRate: 1 + (Math.random()*2 - 1)*opts.pitchVariation };
        press(preset, soundOpts);
        setTimeout(() => { if (!signal.aborted) release(preset, soundOpts); }, 90);
      }
      switch (button.dataset.action) {
        case 'play': player.play(); break;
        case 'pause': player.pause(); break;
        case 'previous': player.skip(-1); break;
        case 'next': player.skip(1); break;
      }
    }, { signal });
  });
}
