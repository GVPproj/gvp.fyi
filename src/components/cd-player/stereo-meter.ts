export function stereoMeter(audio: HTMLAudioElement) {
  let bankPairs: SVGGElement[][] = [];
  let context: AudioContext | undefined;
  let channels: AnalyserNode[] = [];
  let timer: number | undefined;
  const samples = new Float32Array(2048);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  function paint(bank: SVGGElement, count: number) {
    bank.style.clipPath = `inset(0 ${(30 - count) * 100 / 30}% 0 0)`;
  }
  function reset() {
    window.clearTimeout(timer);
    timer = undefined;
    document.removeEventListener('site-motion-change', sample);
    bankPairs.forEach(pair => pair.forEach(bank => paint(bank, 0)));
  }
  function sample() {
    window.clearTimeout(timer);
    if (audio.paused || !bankPairs.length || !channels.length) return;
    channels.forEach((channel, i) => {
      channel.getFloatTimeDomainData(samples);
      let peak = 0;
      for (const value of samples) peak = Math.max(peak, Math.abs(value));
      const db = 20 * Math.log10(peak);
      const count = Math.min(30, Math.max(0, Math.ceil(30 + db)));
      bankPairs.forEach(pair => paint(pair[i], count));
    });
    const motion = document.documentElement.dataset.motion;
    const reduced = motion === undefined ? reducedMotion.matches : motion === 'off';
    if (timer === undefined) document.addEventListener('site-motion-change', sample);
    timer = window.setTimeout(sample, reduced ? 250 : 50);
  }
  audio.addEventListener('playing', sample);
  const silent = ['pause', 'waiting', 'emptied', 'ended', 'error'];
  silent.forEach(event => audio.addEventListener(event, reset));

  return {
    setBanks(next: SVGGElement[][]) {
      reset();
      bankPairs = next.filter(pair => pair.length === 2);
      if (audio.paused) reset();
      else sample();
    },
    activate() {
      if (!window.AudioContext) return;
      if (!context) {
        context = new AudioContext();
        const source = context.createMediaElementSource(audio);
        source.connect(context.destination); // Keep the stereo mix untouched.
        const splitter = context.createChannelSplitter(2);
        source.connect(splitter);
        channels = [0, 1].map(i => {
          const analyser = context!.createAnalyser();
          analyser.fftSize = samples.length;
          splitter.connect(analyser, i);
          return analyser;
        });
      }
      if (context.state !== 'running') void context.resume();
    },
  };
}
