// Chronologie fusionnée des nœuds, regroupée par événement, avec le statut des échéances.
import { useMemo, useState } from 'react';
import { RUNS } from '../data/runs';
import { TIMING } from '../logic/data';
import { eventEntries, type LogEntry } from '../logic/logParser';

const STAGE: Record<string, string> = {
  inject: 'Événement injecté', recv: 'Reçu par A', predict_req: 'Demande de risque', predict: 'Risque calculé',
  risk: 'Risque calculé', decision_req: 'Demande de décision', decision: 'Décision', ALERTE: 'Alerte critique appliquée',
  T3_appel_IA: 'Fin de l\'appel à l\'IA (T3)', T4_portes: 'Allocation de la porte (T4)',
};

function deadlineOf(e: LogEntry): { ok: boolean; text: string } | null {
  if (e.data.kind === 'deadline') return { ok: e.data.ok, text: `${e.data.resp.toFixed(1)} / ${e.data.D} ms` };
  if (e.data.kind === 'decision') {
    const ok = e.data.resp <= TIMING.BUDGET_MS;
    return { ok, text: `${e.data.resp.toFixed(1)} / ${TIMING.BUDGET_MS} ms` };
  }
  return null;
}

export function Chronology({ simEntries, liveEntries }: { simEntries: LogEntry[]; liveEntries: LogEntry[] }) {
  const sources = useMemo(() => [
    ...RUNS.map((r) => ({ key: `rec:${r.key}`, label: `Réel, ${r.policy}${r.six ? ', 6 vols' : ''}`, entries: r.entries })),
    { key: 'sim', label: 'Simulation en cours (salle de contrôle)', entries: eventEntries(simEntries) },
    { key: 'live', label: 'Mode direct', entries: eventEntries(liveEntries) },
  ], [simEntries, liveEntries]);
  const [key, setKey] = useState('rec:ai');
  const src = sources.find((s) => s.key === key) ?? sources[0];
  const groups = useMemo(() => {
    const m = new Map<number, LogEntry[]>();
    for (const e of src.entries) { if (!m.has(e.ev)) m.set(e.ev, []); m.get(e.ev)!.push(e); }
    return [...m.values()].sort((a, b) => a[0].ts - b[0].ts);
  }, [src]);
  const missed = src.entries.filter((e) => deadlineOf(e)?.ok === false).length;

  return (
    <div className="page">
      <h1>Chronologie</h1>
      <p className="lead">Les journaux de l'injecteur et des nœuds, fusionnés et triés par horodatage. Le temps est compté depuis l'événement initial.</p>
      <div className="row" style={{ marginBottom: '1rem' }}>
        <label htmlFor="src">Exécution</label>
        <select id="src" className="field" value={src.key} onChange={(e) => setKey(e.target.value)}>
          {sources.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
        </select>
        <span>{src.entries.length} lignes, {missed === 0 ? 'aucune échéance dépassée' : `${missed} échéance(s) dépassée(s)`}</span>
      </div>
      {groups.length === 0 ? <p>Aucun événement dans cette exécution.</p> : (
        <table className="chrono">
          <thead><tr><th style={{ textAlign: 'right' }}>t (ms)</th><th>Nœud</th><th>Étape</th><th>Détails</th><th>Échéance</th></tr></thead>
          <tbody>
            {groups.map((g) => {
              const t0 = g[0].ts;
              const first = g.find((e) => e.stage === 'inject' || e.stage === 'recv');
              return [
                <tr className="evhead" key={`h${g[0].ev}`}><td colSpan={5}>{first?.details ?? `Événement ${g[0].ev}`}</td></tr>,
                ...g.map((e, i) => {
                  const d = deadlineOf(e);
                  return (
                    <tr key={`${g[0].ev}-${i}`}>
                      <td className="t">{((e.ts - t0) / 1e6).toFixed(1)}</td>
                      <td><span className={`node n-${e.node}`}>{e.node}</span></td>
                      <td>{STAGE[e.stage] ?? e.stage}</td>
                      <td style={{ fontFamily: 'var(--f-data)', fontSize: '0.85rem' }}>{e.details}</td>
                      <td>{d && (d.ok ? <span className="ok">OK {d.text}</span> : <span className="ko">DÉPASSÉE {d.text}</span>)}</td>
                    </tr>
                  );
                }),
              ];
            })}
          </tbody>
        </table>
      )}
      <p className="note" style={{ color: 'var(--papier-3)', marginTop: '1rem' }}>
        Échéances : alerte critique 50 ms, appel de l'IA (T3) 200 ms, allocation (T4) 100 ms, décision {TIMING.BUDGET_MS} ms depuis l'événement (budget du guide).
      </p>
    </div>
  );
}
