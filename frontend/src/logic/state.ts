// État de l'aéroport reconstruit à partir des entrées de journal.
// Sert à la fois à la simulation, au rejeu des exécutions enregistrées et au mode direct.
import { BUS_POOL, BUS_SEATS, GATES, QUEUE_INIT, type Flight, type GateName, measuredRisk, secWaitFor } from './data';
import type { LogEntry } from './logParser';

export type GateStatus = 'libre' | 'occupee' | 'hs';

export interface FlightView {
  id: string;
  delay: number;
  nconn: number;
  dist: Record<GateName, number>;
  risks: Partial<Record<GateName, number>>;
  priority?: number;
  pending: boolean;                       // une demande de décision attend dans C
  decision?: { gate: GateName | 'bus'; gateRisk: number; resp: number; mode: string };
}

export interface BusGroup { flight: string; buses: number }

export interface AirportState {
  t: number;                              // ns de la dernière entrée appliquée
  gates: Record<GateName, { status: GateStatus; owner?: string }>;
  flights: Record<string, FlightView>;
  order: string[];
  queue: number;
  secWait: number;
  busesInUse: BusGroup[];
  busWaiting: BusGroup[];
  alerts: number;
  lastEvent?: LogEntry;
  decisions: { flight: string; gate: GateName | 'bus'; resp: number; ev: number }[];
}

export function initialState(flights: Flight[]): AirportState {
  const gates = Object.fromEntries(GATES.map((g) => [g, { status: 'libre' as GateStatus }])) as AirportState['gates'];
  const fv: Record<string, FlightView> = {};
  for (const f of flights) fv[f.id] = { id: f.id, delay: f.delay, nconn: f.nconn, dist: f.dist, risks: {}, pending: false };
  return {
    t: 0, gates, flights: fv, order: flights.map((f) => f.id), queue: QUEUE_INIT, secWait: secWaitFor(QUEUE_INIT),
    busesInUse: [], busWaiting: [], alerts: 0, decisions: [],
  };
}

/** Jetons du sémaphore des portes = nombre de portes libres (invariant de node_c.c). */
export const semTokens = (s: AirportState) => GATES.filter((g) => s.gates[g].status === 'libre').length;
export const busesFree = (s: AirportState) => BUS_POOL - s.busesInUse.reduce((a, g) => a + g.buses, 0);

function releaseGate(s: AirportState, flight: string) {
  for (const g of GATES) if (s.gates[g].status === 'occupee' && s.gates[g].owner === flight) s.gates[g] = { status: 'libre' };
}
function releaseBuses(s: AirportState, flight: string) {
  s.busesInUse = s.busesInUse.filter((b) => b.flight !== flight);
  s.busWaiting = s.busWaiting.filter((b) => b.flight !== flight);
  // les groupes en attente montent dès qu'il y a assez de bus (sémaphore compteur)
  const still: BusGroup[] = [];
  for (const w of s.busWaiting) {
    if (busesFree(s) >= w.buses) s.busesInUse.push(w); else still.push(w);
  }
  s.busWaiting = still;
}

export function apply(prev: AirportState, e: LogEntry): AirportState {
  const s: AirportState = {
    ...prev, gates: { ...prev.gates }, flights: { ...prev.flights }, busesInUse: [...prev.busesInUse],
    busWaiting: [...prev.busWaiting], decisions: prev.decisions, t: e.ts,
  };
  const d = e.data;
  const fl = (id: string) => (s.flights[id] = { ...s.flights[id], risks: { ...s.flights[id]?.risks } });
  if ((e.stage === 'inject' || e.stage === 'recv') && prev.lastEvent?.ev !== e.ev) s.lastEvent = e;
  switch (d.kind) {
    case 'gate':
      if (e.stage !== 'recv') break;             // l'état change quand A reçoit l'événement
      if (d.state === 'down') {
        const owner = s.gates[d.gate]?.owner;
        s.gates[d.gate] = { status: 'hs' };
        if (owner && s.flights[owner]) { const f = fl(owner); f.decision = undefined; }
      } else if (s.gates[d.gate]?.status === 'hs') s.gates[d.gate] = { status: 'libre' };
      break;
    case 'delay':
      if (e.stage === 'recv' && s.flights[d.flight]) fl(d.flight).delay = d.minutes;
      break;
    case 'queue':
      if (e.stage === 'recv') { s.queue = d.people; s.secWait = secWaitFor(d.people); }
      break;
    case 'predict_req': {
      if (!s.flights[d.flight]) break;
      const f = fl(d.flight);
      const r = measuredRisk(d.flight, f.delay, s.secWait, d.gate);
      if (r !== undefined && f.risks[d.gate] === undefined) f.risks[d.gate] = r;
      break;
    }
    case 'risk':
      if (s.flights[d.flight] && d.gate) fl(d.flight).risks[d.gate] = d.risk;
      else if (s.flights[d.flight] && d.dist !== undefined) {
        const f = fl(d.flight);
        const g = GATES.find((x) => f.dist[x] === d.dist);
        if (g) f.risks[g] = d.risk;
      }
      break;
    case 'decision_req':
      if (!s.flights[d.flight]) break;
      releaseGate(s, d.flight);                  // node_c.c : la nouvelle demande annule l'ancienne affectation
      releaseBuses(s, d.flight);
      { const f = fl(d.flight); f.pending = true; f.priority = d.risk; }
      break;
    case 'decision': {
      if (!s.flights[d.flight]) break;
      const f = fl(d.flight);
      f.pending = false;
      f.decision = { gate: d.gate, gateRisk: d.gateRisk, resp: d.resp, mode: d.mode };
      releaseGate(s, d.flight);
      releaseBuses(s, d.flight);
      if (d.gate !== 'bus') s.gates[d.gate] = { status: 'occupee', owner: d.flight };
      else {
        const need = Math.ceil(f.nconn / BUS_SEATS);
        if (busesFree(s) >= need) s.busesInUse.push({ flight: d.flight, buses: need });
        else s.busWaiting.push({ flight: d.flight, buses: need });
      }
      s.decisions = [...s.decisions, { flight: d.flight, gate: d.gate, resp: d.resp, ev: e.ev }];
      break;
    }
    default:
      if (e.stage === 'ALERTE') s.alerts += 1;
  }
  return s;
}

export function stateAt(flights: Flight[], entries: LogEntry[], upTo = Infinity): AirportState {
  let s = initialState(flights);
  for (const e of entries) { if (e.ts > upTo) break; s = apply(s, e); }
  return s;
}
