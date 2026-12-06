// Simulateur RM / DM / EDF préemptif au pas de 1 ms : portage de py/sched_sim.py (É4).
// Ajout : des « événements simultanés » (jobs sporadiques uniques C, D relâchés au même instant).

export type Policy = 'RM' | 'DM' | 'EDF';
export const POLICIES: Policy[] = ['RM', 'DM', 'EDF'];

export interface Task { name: string; C: number; P: number; D: number }
export interface Burst { count: number; C: number; D: number; at: number } // événements simultanés

interface Job { task: string; rel: number; rem: number; P: number; D: number; dl: number; idx: number; done?: number }

export interface SimOut {
  timeline: (string | null)[];          // tâche exécutée à chaque ms
  misses: { task: string; rel: number }[];
  maxResp: Record<string, number>;      // pire temps de réponse observé (ms)
  H: number;
  U: number;
}

/** round() de Python : arrondi au pair (12,5 → 12), pour retrouver exactement les résultats de sched_sim.py. */
const pyRound = (x: number) => { const f = Math.floor(x), d = x - f; return d > 0.5 || (d === 0.5 && f % 2 === 1) ? f + 1 : f; };
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
const lcm = (a: number, b: number) => (a * b) / gcd(a, b);
export const utilisation = (tasks: Task[]) => tasks.reduce((u, t) => u + t.C / t.P, 0);

const key: Record<Policy, (j: Job) => [number, number, number]> = {
  RM: (j) => [j.P, j.rel, j.idx],
  DM: (j) => [j.D, j.rel, j.idx],
  EDF: (j) => [j.dl, j.rel, j.idx],
};
const less = (a: number[], b: number[]) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };

export function simulate(tasks: Task[], policy: Policy, opts: { scale?: number; minLen?: number; burst?: Burst } = {}): SimOut {
  const scale = opts.scale ?? 1;
  const ts = tasks.map((t) => ({ ...t, C: Math.max(1, pyRound(t.C * scale)) }));
  let H = ts.reduce((h, t) => lcm(h, t.P), 1);
  const minLen = opts.minLen ?? 0;
  H *= Math.max(1, Math.ceil(minLen / H));
  const jobs: Job[] = [];
  const timeline: (string | null)[] = [];
  const missSet = new Map<string, { task: string; rel: number }>();
  let idx = 0;
  const b = opts.burst;
  for (let t = 0; t < H; t++) {
    for (const k of ts) if (t % k.P === 0) jobs.push({ task: k.name, rel: t, rem: k.C, P: k.P, D: k.D, dl: t + k.D, idx: idx++ });
    if (b && b.count > 0 && t === b.at) {
      // sporadiques : pour RM, « période » = inter-arrivée prise égale à D (pire cas habituel)
      for (let i = 0; i < b.count; i++) jobs.push({ task: `E${i + 1}`, rel: t, rem: b.C, P: b.D, D: b.D, dl: t + b.D, idx: idx++ });
    }
    const ready = jobs.filter((j) => j.rem > 0);
    for (const j of ready) if (t >= j.dl) missSet.set(`${j.task}@${j.rel}`, { task: j.task, rel: j.rel });
    if (!ready.length) { timeline.push(null); continue; }
    let best = ready[0];
    for (const j of ready) if (less(key[policy](j), key[policy](best))) best = j;
    best.rem -= 1;
    if (best.rem === 0) best.done = t + 1;
    timeline.push(best.task);
  }
  for (const j of jobs) if (j.rem > 0 && j.dl <= H) missSet.set(`${j.task}@${j.rel}`, { task: j.task, rel: j.rel });
  const maxResp: Record<string, number> = {};
  for (const j of jobs) {
    const r = (j.done ?? H) - j.rel;
    if (j.done !== undefined || j.dl <= H) maxResp[j.task] = Math.max(maxResp[j.task] ?? 0, r);
  }
  const misses = [...missSet.values()].sort((a, c) => (a.task === c.task ? a.rel - c.rel : a.task < c.task ? -1 : 1));
  return { timeline, misses, maxResp, H, U: utilisation(ts) };
}

export const missesByTask = (m: SimOut['misses']) =>
  m.reduce<Record<string, number>>((acc, x) => ((acc[x.task] = (acc[x.task] ?? 0) + 1), acc), {});

// Jeux du dépôt (py/sched_sim.py) : (nom, C, P, D) en ms
const T = (name: string, C: number, P: number, D: number): Task => ({ name, C, P, D });
const OURS = {
  T1_vols: T('T1_vols', 15, 100, 100),
  T2_files: T('T2_files', 30, 500, 500),
  T3_ia: T('T3_ia', 80, 200, 200),
  T4_portes: T('T4_portes', 40, 100, 100),
  T5_decision: T('T5_decision', 20, 50, 50),
};
export const SETS: Record<string, { label: string; tasks: Task[] }> = {
  base: { label: 'base (jeu du sujet)', tasks: [T('T1', 5, 20, 20), T('T2', 10, 50, 50), T('T3', 20, 100, 100)] },
  rm_vs_edf: { label: 'rm_vs_edf', tasks: [T('T1', 2, 5, 5), T('T2', 4, 7, 7)] },
  rm_vs_dm: { label: 'rm_vs_dm', tasks: [T('T1', 2, 10, 10), T('T2', 4, 20, 5)] },
  noeud_A: { label: 'nœud A (T1, T2)', tasks: [OURS.T1_vols, OURS.T2_files] },
  noeud_C: { label: 'nœud C (T5, T4)', tasks: [OURS.T5_decision, OURS.T4_portes] },
  un_seul_cpu: { label: 'un seul CPU (T1 à T5)', tasks: [OURS.T5_decision, OURS.T1_vols, OURS.T4_portes, OURS.T3_ia, OURS.T2_files] },
};
