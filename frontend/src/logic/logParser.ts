// Analyse des journaux.
// Format du dépôt (common/PROTOCOL.md §6) : « ts_ns|noeud|ev_id|etape|details »
// Format court accepté aussi :               « @ts_ns NŒUD message »
import type { GateName } from './data';

export type NodeName = 'INJ' | 'A' | 'B' | 'C' | 'P' | string;

export type EntryData =
  | { kind: 'gate'; gate: GateName; state: 'down' | 'up' }
  | { kind: 'delay'; flight: string; minutes: number }
  | { kind: 'queue'; people: number }
  | { kind: 'predict_req'; flight: string; gate: GateName; dist: number }
  | { kind: 'risk'; flight: string; gate?: GateName; dist?: number; risk: number }
  | { kind: 'decision_req'; flight: string; risk: number }
  | { kind: 'decision'; flight: string; gate: GateName | 'bus'; gateRisk: number; priority: number; mode: string; resp: number }
  | { kind: 'deadline'; resp: number; D: number; ok: boolean }
  | { kind: 'other' };

export interface LogEntry {
  ts: number;          // ns (CLOCK_MONOTONIC) ; dans la simulation : ms × 1e6
  node: NodeName;
  ev: number;          // numéro d'événement (0 si inconnu)
  stage: string;
  details: string;
  data: EntryData;
  simulated?: boolean;
}

const num = (s: string | undefined) => (s === undefined ? NaN : Number(s));
const kv = (s: string) => {
  const out: Record<string, string> = {};
  for (const m of s.matchAll(/([a-zA-Z_]+)=([^\s;]+)/g)) out[m[1]] = m[2];
  return out;
};

export function parseDetails(stage: string, details: string): EntryData {
  const w = details.trim().split(/\s+/);
  if (/GATE_EVENT/.test(details)) {
    const i = w.indexOf('GATE_EVENT');
    return { kind: 'gate', gate: w[i + 1] as GateName, state: w[i + 2] === 'up' ? 'up' : 'down' };
  }
  if (/DELAY_EVENT/.test(details)) {
    const i = w.indexOf('DELAY_EVENT');
    return { kind: 'delay', flight: w[i + 1], minutes: num(w[i + 2]) };
  }
  if (/QUEUE_EVENT/.test(details)) {
    const i = w.indexOf('QUEUE_EVENT');
    return { kind: 'queue', people: num(w[i + 1]) };
  }
  const k = kv(details);
  if (stage === 'predict_req') return { kind: 'predict_req', flight: w[0], gate: w[1] as GateName, dist: num(k.dist) };
  if (stage === 'predict' || stage === 'risk') {
    const gate = /^G\d+$/.test(w[1] ?? '') ? (w[1] as GateName) : undefined;
    return { kind: 'risk', flight: w[0], gate, dist: k.dist ? num(k.dist) : undefined, risk: num(k.risk) };
  }
  if (stage === 'decision_req') return { kind: 'decision_req', flight: w[0], risk: num(k.risk) };
  if (stage === 'decision') {
    return {
      kind: 'decision', flight: w[0], gate: (k.porte === 'bus' || k.porte?.startsWith('AUCUNE') ? 'bus' : k.porte) as GateName | 'bus',
      gateRisk: num(k.risque_porte), priority: num(k.priorite), mode: k.mode ?? '', resp: num(k.reponse_ms),
    };
  }
  if (k.resp_ms !== undefined && k.D_ms !== undefined) {
    return { kind: 'deadline', resp: num(k.resp_ms), D: num(k.D_ms), ok: !/depass|dépass/.test(details) };
  }
  return { kind: 'other' };
}

/** Une ligne de journal → entrée, ou null si la ligne est illisible. */
export function parseLine(line: string): LogEntry | null {
  const s = line.replace(/\r$/, '').trim();
  if (!s) return null;
  if (s.startsWith('@')) {                       // « @ts NŒUD message »
    const m = s.match(/^@(\d+)\s+(\S+)\s*(.*)$/);
    if (!m) return null;
    const msg = m[3];
    const first = msg.split(/\s+/)[0] ?? '';
    const ev = Number(msg.match(/\bev[ =](\d+)/)?.[1] ?? 0);
    const stage = /^[a-z_A-Z0-9]+$/.test(first) ? first.toLowerCase() : 'message';
    const rest = msg.slice(first.length).trim();
    return { ts: Number(m[1]), node: m[2], ev, stage, details: rest || msg, data: parseDetails(stage, rest || msg) };
  }
  const p = s.split('|');
  if (p.length < 4) return null;
  const ts = Number(p[0]), ev = Number(p[2]);
  if (!Number.isFinite(ts) || !Number.isFinite(ev)) return null;
  const details = p.slice(4).join('|');
  return { ts, node: p[1], ev, stage: p[3], details, data: parseDetails(p[3], details) };
}

export function parseLog(text: string): LogEntry[] {
  const out: LogEntry[] = [];
  for (const l of text.split('\n')) { const e = parseLine(l); if (e) out.push(e); }
  return out.sort((a, b) => a.ts - b.ts);
}

/** Étapes du protocole utiles à la chronologie (les lignes des tâches périodiques sont écartées). */
export const PROTOCOL_STAGES = new Set(['inject', 'recv', 'predict_req', 'predict', 'risk', 'decision_req', 'decision', 'T3_appel_IA', 'ALERTE', 'T4_portes']);

/** Garde les événements injectés et tout ce qui porte leur numéro. */
export function eventEntries(entries: LogEntry[]): LogEntry[] {
  const evs = new Set(entries.filter((e) => e.stage === 'inject' || e.stage === 'recv').map((e) => e.ev));
  return entries.filter((e) => evs.has(e.ev) && PROTOCOL_STAGES.has(e.stage));
}
