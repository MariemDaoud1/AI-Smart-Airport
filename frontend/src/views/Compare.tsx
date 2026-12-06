// Comparer deux politiques sur les mêmes événements, côte à côte.
import { useMemo, useState } from 'react';
import { TerminalMap } from '../components/TerminalMap';
import { findRun, measuredAverages } from '../data/runs';
import { TIMING, flightsFor } from '../logic/data';
import { POLICIES, SCENARIOS, simulate } from '../logic/engine';
import type { LogEntry } from '../logic/logParser';
import { stateAt } from '../logic/state';

type Source = 'recorded' | 'sim';
const fr = (x: number) => x.toFixed(1).replace('.', ',');

function useRun(source: Source, policy: string, six: boolean): LogEntry[] | null {
  return useMemo(() => {
    if (source === 'recorded') return findRun(policy, six)?.entries ?? null;
    return simulate({ six, policy: POLICIES[policy], events: SCENARIOS[six ? 'double' : 'prof'].events }).entries;
  }, [source, policy, six]);
}

function Column({ source, six, evIndex, policy, setPolicy }: {
  source: Source; six: boolean; evIndex: number; policy: string; setPolicy: (p: string) => void;
}) {
  const entries = useRun(source, policy, six);
  const evIds = entries ? [...new Set(entries.filter((e) => e.stage === 'inject').map((e) => e.ev))] : [];
  const ev = evIds[evIndex];
  const evEntries = entries?.filter((e) => e.ev === ev) ?? [];
  const t0 = evEntries.find((e) => e.stage === 'inject')?.ts ?? 0;
  const end = evEntries.at(-1)?.ts ?? 0;
  const state = entries ? stateAt(flightsFor(six), entries, end) : null;
  const decisions = evEntries.flatMap((e) => (e.data.kind === 'decision' ? [e.data] : []));
  const max = Math.max(TIMING.BUDGET_MS * 1.25, ...decisions.map((d) => d.resp));
  return (
    <article className="card">
      <header>
        <h2>{policy}</h2>
        <div className="seg" role="group" aria-label="Politique">
          {Object.keys(POLICIES).map((p) => (
            <button key={p} aria-pressed={policy === p} disabled={source === 'recorded' && !findRun(p, six)} onClick={() => setPolicy(p)}>{p}</button>
          ))}
        </div>
      </header>
      {!entries || !state ? <p className="panel">Aucune exécution enregistrée pour ce cas.</p> : (<>
        <div className="mini"><TerminalMap state={state} now={(end - t0) / 1e6} compact /></div>
        <ol className="dec" aria-label="Décisions dans l'ordre de traitement">
          {decisions.map((d) => (
            <li key={d.flight + d.resp}>
              <span>{d.flight}</span>
              <span className={`gate-chip ${d.gate === 'bus' ? 'bus' : ''}`}>{d.gate === 'bus' ? 'bus' : d.gate}</span>
              <span className="bar" aria-hidden="true">
                <i className={policy !== 'fixed' ? 'ai' : ''} style={{ width: `${(d.resp / max) * 100}%` }} />
                <b style={{ left: `${(TIMING.BUDGET_MS / max) * 100}%` }} />
              </span>
              <span>{fr(d.resp)} ms</span>
            </li>
          ))}
        </ol>
      </>)}
    </article>
  );
}

export function Compare() {
  const [source, setSource] = useState<Source>('recorded');
  const [six, setSix] = useState(false);
  const [evIndex, setEvIndex] = useState(0);
  const [left, setLeft] = useState('fixed');
  const [right, setRight] = useState('ai');
  const avg = measuredAverages();
  const evLabels = ['Panne de G12', 'TU701 retardé de 25 min', 'File de 150 personnes'];
  return (
    <div className="page">
      <h1>Comparer deux politiques</h1>
      <p className="lead">Mêmes événements, deux ordonnancements du nœud C. Les barres montrent le temps entre l'événement et la décision ; le trait bordeaux marque le budget de {TIMING.BUDGET_MS} ms.</p>
      <div className="row" style={{ marginBottom: '1rem' }}>
        <div className="seg" role="group" aria-label="Source">
          <button aria-pressed={source === 'recorded'} onClick={() => setSource('recorded')}>Exécutions réelles du 6 décembre</button>
          <button aria-pressed={source === 'sim'} onClick={() => setSource('sim')}>Simulation</button>
        </div>
        <div className="seg" role="group" aria-label="Nombre de vols">
          <button aria-pressed={!six} onClick={() => setSix(false)}>3 vols</button>
          <button aria-pressed={six} onClick={() => { setSix(true); if (left === 'ai first') setLeft('fixed'); if (right === 'ai first') setRight('ai'); }}>6 vols</button>
        </div>
        <div className="seg" role="group" aria-label="Événement">
          {evLabels.map((l, i) => <button key={l} aria-pressed={evIndex === i} onClick={() => setEvIndex(i)}>{l}</button>)}
        </div>
      </div>
      <div className="duo">
        <Column source={source} six={six} evIndex={evIndex} policy={left} setPolicy={setLeft} />
        <Column source={source} six={six} evIndex={evIndex} policy={right} setPolicy={setRight} />
      </div>
      <div className="facts">
        {Object.entries(avg).map(([k, v]) => (
          <div className="fact" key={k}>
            <strong>{fr(v.mean)} ms</strong>
            <span>{k} : TU701 {v.gate === 'bus' ? 'part en bus' : `obtient ${v.gate}`}, moyenne de {v.n} répétitions, depuis l'événement (results/comparaison.txt)</span>
          </div>
        ))}
        <div className="fact">
          <strong>50,5 ms</strong>
          <span>Rapport, chapitre 4 : temps passé dans le nœud C par TU701 en ai (traité en premier, G18, risque 0,23), contre 138,5 ms en fixed où il part en bus</span>
        </div>
        <div className="fact">
          <strong>0,079</strong>
          <span>Score de Brier du modèle calibré, contre 0,148 pour la règle déterministe (results/model_eval.txt)</span>
        </div>
      </div>
    </div>
  );
}
