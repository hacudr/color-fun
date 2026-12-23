// The background music: four calm pieces from Saint-Saëns's The Carnival of the
// Animals, one after another and round again. The recordings are in music/, with
// where they came from in music/CREDITS.md. sound.js says when they play.
//
// Only the piece now playing is kept unpacked, since each takes some 30 MB of
// the iPad's memory; the next is fetched in the pause between them.
const carnival = (() => {
  const PIECES = ['aquarium', 'swan', 'aviary', 'tortoises'];
  const PAUSE = 2; // seconds between pieces
  let at = 0;

  // Returns out, the node the music comes from, start() and stop(seconds): it
  // falls silent after that long, and starts again with the piece it was on.
  return (ctx) => {
    const out = ctx.createGain();
    let source = null;
    let timer = 0;
    let turn = 0; // goes up at every start and stop, so that a late fetch is dropped

    async function play(mine) {
      try {
        const res = await fetch(`music/${PIECES[at]}.mp3`);
        if (!res.ok) throw new Error(res.status);
        const data = await res.arrayBuffer();
        const buffer = await new Promise((done, fail) => ctx.decodeAudioData(data, done, fail));
        if (mine !== turn) return;
        const playing = (source = ctx.createBufferSource());
        playing.buffer = buffer;
        playing.connect(out);
        playing.onended = () => {
          playing.disconnect();
          if (mine !== turn) return;
          source = null;
          at = (at + 1) % PIECES.length;
          timer = setTimeout(play, PAUSE * 1000, mine);
        };
        playing.start();
      } catch {
        if (mine !== turn) return;
        at = (at + 1) % PIECES.length;
        timer = setTimeout(play, 5000, mine); // it cannot be had: on to the next
      }
    }

    return {
      out,
      start() {
        clearTimeout(timer);
        play(++turn);
      },
      stop(seconds) {
        clearTimeout(timer);
        turn++;
        if (source) source.stop(ctx.currentTime + seconds);
        source = null;
      },
    };
  };
})();
