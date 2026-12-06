// Horloge de lecture : fait avancer le temps simulé au ralenti et saute les longues périodes calmes.
import { useEffect, useRef, useState } from 'react';

export interface Playback {
  now: number;                 // ms depuis le début de l'exécution
  playing: boolean;
  speed: number;               // ms simulées par ms réelle
  setPlaying: (p: boolean) => void;
  setSpeed: (s: number) => void;
  seek: (ms: number) => void;
}

/** marks : instants (ms) où il se passe quelque chose ; la lecture saute les trous > gap. */
export function usePlayback(endMs: number, marks: number[], opts: { follow?: boolean } = {}): Playback {
  const [now, setNow] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(0.2);
  const ref = useRef({ now: 0, endMs, marks, playing, speed });
  ref.current.endMs = endMs; ref.current.marks = marks; ref.current.playing = playing; ref.current.speed = speed;

  useEffect(() => {
    let raf = 0, last = performance.now();
    const tick = (t: number) => {
      const dt = Math.min(64, t - last); last = t;
      const r = ref.current;
      if (r.playing && (r.now < r.endMs || opts.follow)) {
        let n = r.now + dt * r.speed;
        // saut des périodes calmes : si rien avant 300 ms, on va juste avant la prochaine marque
        const next = r.marks.find((m) => m > r.now);
        if (next !== undefined && next - r.now > 300) n = next - 60;
        if (!opts.follow) n = Math.min(n, r.endMs);
        r.now = n; setNow(n);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [opts.follow]);

  return {
    now, playing, speed, setPlaying, setSpeed,
    seek: (ms) => { ref.current.now = ms; setNow(ms); },
  };
}

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
