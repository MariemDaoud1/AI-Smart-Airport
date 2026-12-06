// Exécutions réelles enregistrées (copies de results/events_*.log, voir scripts/import-runs.mjs).
import { eventEntries, parseLog, type LogEntry } from '../logic/logParser';

const files = import.meta.glob('./runs/*.log', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const comparaison = Object.values(import.meta.glob('./runs/comparaison.txt', { query: '?raw', import: 'default', eager: true }) as Record<string, string>)[0] ?? '';

export interface RecordedRun { key: string; policy: string; six: boolean; entries: LogEntry[] }

export const RUNS: RecordedRun[] = Object.entries(files).map(([path, text]) => {
  const key = path.replace(/^.*events_/, '').replace(/\.log$/, '');
  return {
    key,
    policy: key.replace('_6vols', '').replace('_', ' '),
    six: key.endsWith('_6vols'),
    entries: eventEntries(parseLog(text)),
  };
}).sort((a, b) => a.key.localeCompare(b.key));

export const findRun = (policy: string, six: boolean) => RUNS.find((r) => r.policy === policy && r.six === six);

/** Moyennes des répétitions de results/comparaison.txt : temps de réponse de TU701 (panne de G12). */
export function measuredAverages() {
  const acc: Record<string, { sum: number; n: number; gate: string }> = {};
  for (const l of comparaison.split('\n')) {
    const m = l.match(/^(.+?) rep\d+ : DECISION TU701 .*?\sporte=(\S+) .*réponse=([\d.]+) ms/);
    if (!m) continue;
    const k = m[1];
    acc[k] ??= { sum: 0, n: 0, gate: m[2] === 'AUCUNE->bus' ? 'bus' : m[2] };
    acc[k].sum += Number(m[3]); acc[k].n += 1;
  }
  return Object.fromEntries(Object.entries(acc).map(([k, v]) => [k, { mean: v.sum / v.n, n: v.n, gate: v.gate }]));
}
