import { setPath, wireUp, press, release } from 'button-sounds';
import { stereoMeter } from './stereo-meter';

type Track = { title: string; src: string };
type Playlist = { title: string; tracks: Track[] };
type Selection = { playlist: Playlist; index: number };
type Player = ReturnType<typeof createPlayback>;

let playback: Player | undefined;
let bindings: AbortController | undefined;

function pageTracks(journal: Playlist) {
  return [...document.querySelectorAll<HTMLElement>('.music-player')].flatMap(root => {
    const rows = [...root.querySelectorAll<HTMLElement>('li[data-src]')];
    // A release supplies its own queue. Journal posts show just one row of the site-wide queue.
    const playlist = root.dataset.playlist ? {
      title: root.dataset.playlist,
      tracks: rows.map(row => ({ title: row.dataset.title!, src: row.dataset.src! })),
    } : journal;
    return rows.map((row, i) => ({
      row, playlist,
      index: playlist === journal ? journal.tracks.findIndex(track => track.src === row.dataset.src) : i,
    })).filter(entry => entry.index !== -1);
  });
}

function mountPlayer() {
  const host = document.querySelector<HTMLElement>('#cd-playback');
  const mini = document.querySelector<HTMLElement>('[data-mini-player]');
  if (!host || !mini) return;
  const journal: Playlist = { title: 'Music Journal', tracks: JSON.parse(host.dataset.tracks ?? '[]') };
  const entries = pageTracks(journal);
  const initial = journal.tracks.length ? journal : entries[0]?.playlist;
  if (!playback && !initial) {
    mini.hidden = true;
    return;
  }
  const player = playback ??= createPlayback(host, initial);
  bindings?.abort();
  bindings = new AbortController();
  const { signal } = bindings;
  mountMini(mini, player, signal);
  for (const { row, playlist, index } of entries) mountEntry(row, { playlist, index }, player, signal);

  const banks = (root: HTMLElement) => [...root.querySelectorAll<SVGGElement>('[data-meter-bank]')];
  const headerBanks = banks(mini);
  let metered: string | undefined;
  player.observe(() => {
    const { src } = player.snapshot();
    if (metered === src) return;
    metered = src;
    const active = entries.filter(({ row }) => row.dataset.src === src);
    player.setBanks([headerBanks, ...active.map(({ row }) => banks(row))]);
  }, signal);
}

// Restore the transport before the incoming snapshot, not after page scripts load.
mountPlayer();
document.addEventListener('astro:after-swap', mountPlayer);
document.addEventListener('astro:before-swap', () => {
  bindings?.abort();
  playback?.setBanks([]);
});

function createPlayback(host: HTMLElement, playlist: Playlist) {
  const audio = host.querySelector('audio')!;
  const meter = stereoMeter(audio);
  let index = 0;
  let failed = false;

  function snapshot() {
    const error = failed || audio.error;
    return {
      index, count: playlist.tracks.length, seconds: Math.floor(audio.currentTime),
      playlist: playlist.title, src: playlist.tracks[index].src,
      title: error ? 'Unable to play track' : playlist.tracks[index].title,
      loaded: audio.hasAttribute('src'), failed: Boolean(error),
      playing: !error && !audio.paused,
    };
  }
  function play(selection?: Selection) {
    if (selection) ({ playlist, index } = selection);
    failed = false;
    const { src } = playlist.tracks[index];
    if (audio.getAttribute('src') !== src || audio.error) audio.src = src;
    meter.activate();
    audio.play().catch(error => {
      if (error.name !== 'AbortError') { failed = true; audio.dispatchEvent(new Event('cd-change')); }
    });
    audio.dispatchEvent(new Event('cd-change'));
  }
  function skip(offset: number, resume = !audio.paused) {
    if (!playlist.tracks[index + offset]) return;
    index += offset;
    if (resume) return play();
    failed = false;
    audio.src = playlist.tracks[index].src;
    audio.load();
    audio.dispatchEvent(new Event('cd-change'));
  }
  function pause() { audio.pause(); }
  function stop() { pause(); audio.currentTime = 0; audio.dispatchEvent(new Event('cd-change')); }
  function observe(render: () => void, signal: AbortSignal) {
    for (const event of ['timeupdate', 'play', 'pause', 'error', 'cd-change']) {
      audio.addEventListener(event, render, { signal });
    }
    render();
  }
  audio.addEventListener('ended', () => index + 1 < playlist.tracks.length ? skip(1, true) : stop());

  return { snapshot, observe, play, pause, skip, setBanks: meter.setBanks };
}

function formatTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function mountMini(mini: HTMLElement, player: Player, signal: AbortSignal) {
  const title = mini.querySelector('[data-mini-title]')!;
  const playlist = mini.querySelector('[data-playlist-title]')!;
  const trackNumber = mini.querySelector('[data-track]')!;
  const trackTitle = mini.querySelector('.track-title')!;
  const time = mini.querySelector('[data-time]')!;
  bindTransport(mini, player, signal);
  player.observe(() => {
    const track = player.snapshot();
    if (title.textContent !== track.title) title.textContent = track.title;
    if (playlist.textContent !== track.playlist) playlist.textContent = track.playlist;
    trackNumber.textContent = String(track.index + 1).padStart(2, '0');
    if (trackTitle.textContent !== track.title) trackTitle.textContent = track.title;
    time.textContent = formatTime(track.seconds);
  }, signal);
  mini.inert = false;
}

function mountEntry(entry: HTMLElement, selection: Selection, player: Player, signal: AbortSignal) {
  const time = entry.querySelector('[data-time]')!;
  const error = entry.querySelector<HTMLElement>('[role=status]')!;
  bindTransport(entry, player, signal, selection);
  player.observe(() => {
    const track = player.snapshot();
    const current = track.src === entry.dataset.src;
    const elapsed = formatTime(current ? track.seconds : 0);
    if (time.textContent !== elapsed) time.textContent = elapsed;
    error.hidden = !current || !track.failed;
  }, signal);
  entry.querySelector('audio')!.remove();
  entry.querySelector<HTMLElement>('.controls')!.hidden = false;
}

function animateSelection(button: HTMLElement, icon: Element) {
  if (document.documentElement.dataset.motion !== 'on') return;
  // At narrower widths the transport lives inside the closed menu.
  const target = [...document.querySelectorAll('.header-actions :is([data-action=play], [data-action=pause], .menu-toggle)')]
    .find(element => element.getClientRects().length);
  if (!target) return;
  const center = (element: Element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return `translate(${x + width / 2}px, ${y + height / 2}px) translate(-50%, -50%)`;
  };
  return icon.animate([
    { transform: center(button), opacity: 1 },
    { offset: .9, opacity: 1 },
    { transform: center(target), opacity: 0 },
  ], { duration: 500, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' });
}

function bindTransport(root: HTMLElement, player: Player, signal: AbortSignal, selection?: Selection) {
  const previous = root.querySelector<HTMLButtonElement>('[data-action=previous]');
  const toggle = root.querySelector<HTMLButtonElement>('[data-action=play], [data-action=pause]')!;
  const next = root.querySelector<HTMLButtonElement>('[data-action=next]');
  const label = root.querySelector('.title') ? ` ${root.dataset.title}` : '';
  let handoff: Animation | undefined;
  player.observe(() => {
    const track = player.snapshot();
    const playing = track.playing && (!selection || track.src === root.dataset.src);
    if (previous) previous.disabled = track.index === 0;
    if (next) next.disabled = track.index === track.count - 1;
    const action = playing ? 'pause' : 'play';
    if (toggle.dataset.action !== action) {
      handoff?.cancel();
      toggle.dataset.action = action;
    }
    const name = (playing ? 'Pause' : 'Play') + label;
    if (toggle.title !== name) toggle.ariaLabel = toggle.title = name;
  }, signal);
  setPath('/audio/transport');
  const preset = 'uhk-soft';
  const opts = { volume: 0.5, lofi: false, pitchVariation: 0.1 };
  root.querySelectorAll<HTMLButtonElement>('[data-action]').forEach(button => {
    const remove = wireUp(button, preset, opts);
    signal.addEventListener('abort', remove, { once: true });
    // A quick tap can start and end between paints. Keep the downstroke for 100ms;
    // native :active covers longer holds, including release outside the button.
    let pressTimer: number;
    button.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0 || button.disabled) return;
      clearTimeout(pressTimer);
      button.setAttribute('data-press', '');
      pressTimer = window.setTimeout(() => button.removeAttribute('data-press'), 100);
    }, { signal });
    button.addEventListener('click', event => {
      if (!event.detail) {
        const soundOpts = { ...opts, playbackRate: 1 + (Math.random()*2 - 1)*opts.pitchVariation };
        press(preset, soundOpts);
        setTimeout(() => { if (!signal.aborted) release(preset, soundOpts); }, 90);
      }
      switch (button.dataset.action) {
        case 'play': {
          const { src, loaded } = player.snapshot();
          player.play(selection);
          if (selection && event.detail && (!loaded || src !== root.dataset.src)) {
            handoff = animateSelection(button, root.querySelector('.handoff')!);
          }
          break;
        }
        case 'pause': player.pause(); break;
        case 'previous': player.skip(-1); break;
        case 'next': player.skip(1); break;
      }
    }, { signal });
  });
}
