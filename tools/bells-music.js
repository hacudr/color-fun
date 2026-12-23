// The background music: a slow, bright piece in three for celesta, harp and soft
// strings, written for the app and played by it as it goes, so that there is no
// recording to fetch. Three strains of eight bars come round in turn.
// The harp and strings always play; the celesta takes one of a strain's two
// tunes, or now and then rests; and each round is in another key, so that it is
// long before the same thing is heard twice. sound.js says when it plays.
//
// ctx = the audio context, start = the round to begin on. Returns out, the node
// it comes from, to be connected by the caller, and write(until), which sets
// down every bar that begins before that time on the context's clock.
const ambience = (() => {
  const BEAT = 0.52; // seconds for each of a bar's six steps
  // each bar: the harp's six notes, the first of them the bass; the strings' chord
  const D = ['D3 A3 D4 F#4 A4 F#4', 'D3 A3 F#4'];
  const D_LOW = ['F#2 D3 A3 D4 F#4 D4', 'F#3 A3 D4'];
  const G = ['G2 D3 B3 D4 F#4 D4', 'G3 B3 D4'];
  const BM = ['B2 F#3 B3 D4 F#4 D4', 'F#3 B3 D4'];
  const A = ['A2 E3 A3 C#4 E4 C#4', 'E3 A3 C#4'];
  const A_SUS = ['A2 E3 A3 D4 E4 D4', 'E3 A3 D4'];
  const A_OVER_G = ['G2 E3 A3 C#4 E4 C#4', 'E3 A3 C#4'];
  const FSM = ['F#2 C#3 A3 C#4 E4 C#4', 'F#3 A3 C#4'];
  const EM = ['E2 B2 G3 B3 D4 B3', 'E3 G3 B3'];
  // the raised fourth, which is where most of the magic is
  const E_OVER_D = ['D3 B3 E4 G#4 B4 G#4', 'D3 B3 G#4'];

  // the tunes, a bar between each |, notes as name/steps and - for a rest
  const STRAINS = {
    float: {
      bars: [D, G, D_LOW, G, BM, G, A_SUS, A],
      tunes: [
        'F#5/3 A5/3 | B5/4 A5/2 | F#5/3 E5 D5/2 | D5/2 E5/4 | F#5/3 A5/3 | B5/2 D6/4 | B5/2 A5/2 E5/2 | E5/6',
        'A5/2 F#5 A5/3 | D6/3 B5/3 | A5/6 | B5/2 A5/2 D5/2 | D5 F#5 B5/4 | A5/3 G5/3 | E5/3 D5/3 | E5/6',
      ],
    },
    rise: {
      bars: [G, A_OVER_G, FSM, BM, EM, A, D, D],
      tunes: [
        'B5/2 D6 B5/3 | C#6/3 A5/3 | A5/2 C#6 A5/3 | B5/3 F#5/3 | G5/2 B5 G5/3 | A5/3 E5/3 | F#5/6 | -/6',
        'D6/6 | E6/3 C#6/3 | C#6/6 | D6/3 B5/3 | B5/6 | C#6/3 A5/3 | D6/6 | -/6',
      ],
    },
    gleam: {
      bars: [D, E_OVER_D, D, E_OVER_D, G, G, D, D],
      tunes: [
        'D5 F#5 A5 D6/3 | E6/3 B5/3 | A5 F#5 A5 D6/3 | G#5/3 B5/3 | D6/3 B5/3 | B5/2 A5/2 G5/2 | F#5/6 | -/6',
        'A5/6 | G#5/3 E5/3 | A5/6 | B5/3 G#5/3 | B5/6 | D6/6 | A5/6 | -/6',
      ],
    },
  };
  const ROUND = ['float', 'rise', 'gleam', 'float', 'rise'];
  // semitones from D for each round: C, F, C, G. The app's own little sounds
  // (SCALE in sound.js) use only C D E G A, which belong to all three keys, so
  // they chime in with the music whenever they come.
  const KEYS = [-2, 3, -2, 5];

  // [multiple of the pitch, level, how long it lasts beside the lowest]
  const CELESTA = [[1, 1, 1], [2, 0.12, 0.7], [4, 0.16, 0.35], [6.9, 0.04, 0.12]];
  const HARP = [[1, 1, 1], [2, 0.32, 0.6], [3, 0.12, 0.4]];

  const SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const pitch = (name) => 12 * (+name.slice(-1) + 1) + SEMITONES[name[0]] + (name[1] === '#' ? 1 : 0);
  const hertz = (p) => 440 * Math.pow(2, (p - 69) / 12);

  return (ctx, start = 0) => {
    const out = ctx.createGain();
    const dry = ctx.createGain();
    dry.connect(out);

    // a wide, soft hall, whose echoes grow duller as they die
    const length = Math.floor(ctx.sampleRate * 4);
    const hall = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = hall.getChannelData(ch);
      for (let i = 0, last = 0; i < length; i++) {
        const left = 1 - i / length;
        last += (0.12 + 0.5 * left) * (Math.random() * 2 - 1 - last);
        data[i] = last * left * left * left * Math.min(1, i / (ctx.sampleRate * 0.02));
      }
    }
    const reverb = ctx.createConvolver();
    reverb.buffer = hall;
    const wet = ctx.createGain();
    wet.gain.value = 0.7;
    dry.connect(reverb).connect(wet).connect(out);

    // where each instrument sits, left to right
    const seat = (x) => {
      if (!ctx.createStereoPanner) return dry;
      const pan = ctx.createStereoPanner();
      pan.pan.value = x;
      pan.connect(dry);
      return pan;
    };
    const celesta = seat(0.25);
    const harp = seat(-0.3);
    const strings = ctx.createBiquadFilter();
    strings.type = 'lowpass';
    strings.frequency.value = 900;
    strings.connect(dry);

    // a note struck or plucked, left to ring
    function ring(partials, to, p, when, level, seconds) {
      for (const [multiple, gain, lasts] of partials) {
        const freq = hertz(p) * multiple;
        if (freq > 12000) continue;
        const end = when + seconds * lasts;
        const osc = ctx.createOscillator();
        const env = ctx.createGain();
        osc.frequency.value = freq;
        env.gain.setValueAtTime(0, when);
        env.gain.linearRampToValueAtTime(level * gain, when + 0.008);
        env.gain.exponentialRampToValueAtTime(0.00005, end);
        osc.connect(env).connect(to);
        osc.start(when);
        osc.stop(end + 0.02);
      }
    }

    // a chord held by the strings, swelling in and out over the bars beside it
    function hold(p, when, seconds) {
      for (const cents of [-5, 5]) {
        const osc = ctx.createOscillator();
        const env = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.value = hertz(p);
        osc.detune.value = cents;
        env.gain.setValueAtTime(0, when);
        env.gain.linearRampToValueAtTime(0.022, when + seconds * 0.5);
        env.gain.setValueAtTime(0.022, when + seconds * 0.8);
        env.gain.linearRampToValueAtTime(0, when + seconds * 1.5);
        osc.connect(env).connect(strings);
        osc.start(when);
        osc.stop(when + seconds * 1.5 + 0.02);
      }
    }

    // no two notes quite together, nor quite as loud
    const late = () => Math.random() * 0.018;
    const touch = () => 0.85 + Math.random() * 0.3;

    let round = start;
    let strain = 0;
    let bar = 0;
    let tune = null;
    let at = 0;

    // The next bar, written down to begin at `at`.
    function next() {
      const { bars, tunes } = STRAINS[ROUND[strain]];
      const shift = KEYS[round % KEYS.length];
      // each strain's tune is chosen as it begins; about one in five has none
      if (bar === 0) tune = Math.random() < 0.2 && strain ? null : tunes[Math.floor(Math.random() * tunes.length)].split(' | ');
      const [plucks, chord] = bars[bar];
      plucks.split(' ').forEach((name, i) => ring(HARP, harp, pitch(name) + shift, at + i * BEAT + late(), (i ? 0.05 : 0.075) * touch(), i ? 2.6 : 4));
      chord.split(' ').forEach((name) => hold(pitch(name) + shift, at, 6 * BEAT));
      let step = 0;
      for (const sung of tune ? tune[bar].split(' ') : []) {
        const [name, steps = 1] = sung.split('/');
        if (name !== '-') ring(CELESTA, celesta, pitch(name) + shift, at + step * BEAT + late(), 0.085 * touch(), 3.2);
        step += +steps;
      }
      // a strain that ends on a bare bar has a run of small bells go up over it
      if (tune && tune[bar] === '-/6' && Math.random() < 0.7) {
        ['D6', 'F#6', 'A6', 'B6', 'D7'].forEach((name, i) => ring(CELESTA, celesta, pitch(name) + shift, at + BEAT + i * 0.13, 0.02 + i * 0.002, 2.4));
      }
      at += 6 * BEAT;
      if (++bar === bars.length) {
        bar = 0;
        if (++strain === ROUND.length) {
          strain = 0;
          round++;
          at += 3 * BEAT; // a breath before the new key
        }
      }
    }

    return {
      out,
      write(until) {
        // begun, or silent for a while: take it up from now
        if (at < ctx.currentTime) at = ctx.currentTime + 0.2;
        while (at < until) next();
      },
    };
  };
})();
