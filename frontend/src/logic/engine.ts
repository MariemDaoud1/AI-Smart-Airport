// Simulation du système dans le navigateur (mode simulation).
// Reproduit la logique des nœuds A (c/node_a.c) et C (c/node_c.c) : ticks de T1/T2,
// appel de l'IA par vol et par porte candidate, fenêtre de regroupement, T5 toutes les 50 ms,
// T4 au plus une fois par 100 ms, politique fixed/ai, porte au risque minimal ou première libre.
// Les risques viennent des mesures réelles (data.ts) ; les durées sont simulées.
import { GATES, TIMING as T, flightsFor, measuredRisk, secWaitFor, QUEUE_INIT, SEC_DELTA, type GateName } from './data';
import { parseDetails, type LogEntry } from './logParser';

export type Order = 'fixed' | 'ai';
export interface Policy { order: Order; gate: 'min' | 'first' }
export const POLICIES: Record<string, Policy> = {
  fixed: { order: 'fixed', gate: 'min' },
  ai: { order: 'ai', gate: 'min' },
  'ai first': { order: 'ai', gate: 'first' },
};

export type InjectEvent =
  | { at: number; kind: 'gate'; gate: GateName; state: 'down' | 'up' }
  | { at: number; kind: 'delay'; flight: string; minutes: number }
  | { at: number; kind: 'queue'; people: number };

export interface SimInput { six: boolean; policy: Policy; events: InjectEvent[] }
export interface SimResult { entries: LogEntry[]; error?: string; endMs: number }

export const SCENARIOS: Record<string, { label: string; six: boolean; events: InjectEvent[] }> = {
  reference: { label: 'Panne de G12', six: false, events: [{ at: 0, kind: 'gate', gate: 'G12', state: 'down' }] },
  prof: {
    label: 'Démo du professeur', six: false, events: [
      { at: 0, kind: 'gate', gate: 'G12', state: 'down' },
      { at: 2000, kind: 'delay', flight: 'TU701', minutes: 25 },
      { at: 4000, kind: 'queue', people: 150 },
    ],
  },
  double: {
    label: 'Événements doublés (6 vols)', six: true, events: [
      { at: 0, kind: 'gate', gate: 'G12', state: 'down' },
      { at: 2000, kind: 'delay', flight: 'TU701', minutes: 25 },
      { at: 4000, kind: 'queue', people: 150 },
    ],
  },
};

export const eventText = (e: InjectEvent) =>
  e.kind === 'gate' ? `GATE_EVENT ${e.gate} ${e.state}` : e.kind === 'delay' ? `DELAY_EVENT ${e.flight} ${e.minutes}` : `QUEUE_EVENT ${e.people}`;

const r1 = (x: number) => Math.round(x * 10) / 10;
const r3 = (x: number) => x.toFixed(3);

interface CJob { flight: string; risk: number; r: number[]; t0: number; ev: number; seq: number; arrival: number }
type CInput = { t: number; kind: 'gate'; gate: GateName; down: boolean; ev: number } | { t: number; kind: 'req'; job: Omit<CJob, 'seq' | 'arrival'> };

export function simulate({ six, policy, events }: SimInput): SimResult {
  const flights = flightsFor(six).map((f) => ({ ...f }));
  const out: LogEntry[] = [];
  const push = (ms: number, node: string, ev: number, stage: string, details: string) =>
    out.push({ ts: Math.round(ms * 1e6), node, ev, stage, details, data: parseDetails(stage, details), simulated: true });
  const dl = (resp: number, D: number) => `resp_ms=${resp.toFixed(3)};D_ms=${D};${resp <= D ? 'respectee' : 'depassee'}`;

  // ---------------- nœud A ----------------
  const down: Record<GateName, boolean> = { G12: false, G15: false, G18: false };
  let sec = secWaitFor(QUEUE_INIT);
  let t3Last = -Infinity, t3Free = 0;
  const cIn: CInput[] = [];
  let error: string | undefined;

  const evaluate = (start: number, ev: number, t0: number, mask: string[]) => {
    const s0 = Math.max(start, t3Last + T.T3_MIN, t3Free);
    t3Last = s0;
    let cur = s0;
    const res: { id: string; r: number[]; prio: number }[] = [];
    for (const f of flights) {
      if (!mask.includes(f.id)) continue;
      const r = GATES.map(() => 9);
      for (const [gi, g] of GATES.entries()) {
        if (down[g]) continue;
        const x = measuredRisk(f.id, f.delay, sec, g);
        if (x === undefined) {
          error ??= `Risque non mesuré pour ${f.id} à ${g} (retard ${f.delay} min, attente ${sec} min). Ce cas n'a pas été mesuré : lancez-le en mode direct.`;
          continue;
        }
        push(cur, 'A', ev, 'predict_req', `${f.id} ${g} dist=${f.dist[g]}`);
        cur += T.NET_MS + T.INFER_MS;
        push(cur, 'B', ev, 'predict', `${f.id} ${g} dist=${f.dist[g]} risk=${r3(x)}`);
        cur += T.NET_MS;
        r[gi] = x;
      }
      const prio = Math.min(...r);
      res.push({ id: f.id, r, prio: prio >= 9 ? 1 : prio });
    }
    push(cur, 'A', ev, 'T3_appel_IA', dl(cur - s0, T.T3_D));
    for (const x of res) {
      push(cur, 'A', ev, 'decision_req', `${x.id} risk=${r3(x.prio)}`);
      cIn.push({ t: cur + T.NET_MS, kind: 'req', job: { flight: x.id, risk: x.prio, r: x.r, t0, ev } });
    }
    t3Free = cur;
  };

  const sorted = [...events].sort((a, b) => a.at - b.at);
  sorted.forEach((e, i) => {
    const ev = i + 1;
    push(e.at, 'INJ', ev, 'inject', eventText(e));
    const recv = e.at + 0.3;
    push(recv, 'A', ev, 'recv', eventText(e));
    if (e.kind === 'queue') {
      const tick = Math.ceil(recv / T.T2_P) * T.T2_P;
      const w = secWaitFor(e.people);
      if (Math.abs(w - sec) >= SEC_DELTA) { sec = w; evaluate(tick, ev, e.at, flights.map((f) => f.id)); }
      return;
    }
    const tick = Math.ceil(recv / T.T1_P) * T.T1_P;
    if (e.kind === 'delay') {
      const f = flights.find((x) => x.id === e.flight);
      if (!f) return;
      f.delay = e.minutes;
      evaluate(tick, ev, e.at, [f.id]);
    } else {
      down[e.gate] = e.state === 'down';
      cIn.push({ t: tick + T.NET_MS, kind: 'gate', gate: e.gate, down: e.state === 'down', ev });
      evaluate(tick, ev, e.at, flights.map((f) => f.id));
    }
  });

  // ---------------- nœud C ----------------
  const gst: Record<GateName, { s: 0 | 1 | 2; owner?: string }> = { G12: { s: 0 }, G15: { s: 0 }, G18: { s: 0 } };
  const q: CJob[] = [];
  let seqc = 0, lastArrival = -Infinity, lastK = -1000;
  const agenda: { t: number; run: () => void }[] = [];
  const release = (flight: string) => { for (const g of GATES) if (gst[g].s === 1 && gst[g].owner === flight) gst[g] = { s: 0 }; };

  for (const c of cIn) {
    agenda.push({
      t: c.t, run: () => {
        if (c.kind === 'gate') {
          if (c.down) {
            gst[c.gate] = { s: 2 };
            push(c.t + 0.2, 'C', c.ev, 'ALERTE', dl(0.2, T.ALERT_D));
          } else if (gst[c.gate].s === 2) gst[c.gate] = { s: 0 };
          return;
        }
        release(c.job.flight);
        const k = q.findIndex((x) => x.flight === c.job.flight);
        if (k >= 0) q[k] = { ...c.job, seq: q[k].seq, arrival: q[k].arrival };
        else q.push({ ...c.job, seq: seqc++, arrival: c.t });
        lastArrival = c.t;
      },
    });
  }
  const lastInput = Math.max(0, ...cIn.map((c) => c.t));
  const end = lastInput + 1500;
  for (let k = 0; k * T.T5_P <= end; k++) {
    const t = k * T.T5_P;
    agenda.push({
      t, run: () => {
        if (!q.length || (k - lastK) * T.T5_P < T.T4_MIN) return;
        const oldest = Math.min(...q.map((x) => x.arrival));
        if (t - lastArrival < T.BATCH_MS && t - oldest < T.MAX_WAIT_MS) return;
        let b = 0;
        q.forEach((x, i) => {
          const s = policy.order === 'ai' ? x.risk + (t - x.arrival) / T.AGING_MS : -x.seq;
          const sb = policy.order === 'ai' ? q[b].risk + (t - q[b].arrival) / T.AGING_MS : -q[b].seq;
          if (s > sb) b = i;
        });
        const j = q.splice(b, 1)[0];
        lastK = k;
        const t4 = t + T.T5_C;
        agenda.push({
          t: t4, run: () => {
            release(j.flight);
            let g = -1;
            GATES.forEach((name, i) => {
              if (gst[name].s !== 0 || j.r[i] >= 9) return;
              if (g < 0 || (policy.gate === 'min' && j.r[i] < j.r[g])) g = i;
            });
            if (g >= 0) gst[GATES[g]] = { s: 1, owner: j.flight };
            const td = t4 + T.T4_C;
            push(td, 'C', j.ev, 'T4_portes', dl(T.T4_C, T.T4_D));
            push(td, 'C', j.ev, 'decision',
              `${j.flight} porte=${g >= 0 ? GATES[g] : 'bus'} risque_porte=${r3(g >= 0 ? j.r[g] : 0)} priorite=${r3(j.risk)} mode=${policy.order} reponse_ms=${r1(td - j.t0)}`);
          },
        });
      },
    });
  }
  // exécution de l'agenda dans l'ordre du temps (les ajouts en cours de route sont insérés)
  // (choix stable : à instant égal, l'ordre d'ajout est conservé)
  while (agenda.length) {
    let m = 0;
    for (let k = 1; k < agenda.length; k++) if (agenda[k].t < agenda[m].t) m = k;
    agenda.splice(m, 1)[0].run();
  }
  out.sort((a, b) => a.ts - b.ts);
  return { entries: out, error, endMs: out.length ? out[out.length - 1].ts / 1e6 : 0 };
}

/** Décisions finales d'un événement : vol → porte ou bus, dans l'ordre de traitement. */
export function decisionsOf(entries: LogEntry[], ev?: number) {
  return entries.filter((e) => e.data.kind === 'decision' && (ev === undefined || e.ev === ev))
    .map((e) => (e.data.kind === 'decision' ? { flight: e.data.flight, gate: e.data.gate, resp: e.data.resp, ev: e.ev } : null))
    .filter((x): x is NonNullable<typeof x> => x !== null);
}
