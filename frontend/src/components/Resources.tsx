import { BUS_POOL, BUS_SEATS, GATES } from '../logic/data';
import { busesFree, semTokens, type AirportState } from '../logic/state';

export function Resources({ state }: { state: AirportState }) {
  const tokens = semTokens(state);
  const inUse = state.busesInUse.flatMap((b) => Array.from({ length: b.buses }, () => b.flight));
  return (
    <div className="res">
      <span>Sémaphore des portes</span>
      <span className="tokens" aria-label={`${tokens} jeton(s) sur 3 : portes libres`}>
        {GATES.map((g, i) => <span key={g} className={`token ${i < tokens ? 'on' : ''}`} />)}
        <span style={{ marginLeft: '0.4rem' }}>{tokens} libre{tokens > 1 ? 's' : ''}</span>
      </span>
      <span>Mutex de la table</span>
      <span>{GATES.map((g) => `${g} ${state.gates[g].status === 'hs' ? 'hors service' : state.gates[g].owner ?? 'libre'}`).join(', ')}</span>
      <span>Bus ({BUS_POOL} × {BUS_SEATS} places)<span className="tag-sim">simulé</span></span>
      <span className="buses" aria-label={`${busesFree(state)} bus libres sur ${BUS_POOL}`}>
        {Array.from({ length: BUS_POOL }, (_, i) => <span key={i} className={`bus ${inUse[i] ? 'busy' : ''}`}>{inUse[i] ?? 'libre'}</span>)}
      </span>
      {state.busWaiting.length > 0 && (<>
        <span>Groupes en attente</span>
        <span>{state.busWaiting.map((w) => <span key={w.flight} className="wait">{w.flight} : {w.buses} bus</span>)}</span>
      </>)}
      <span>Alertes critiques</span>
      <span>{state.alerts} (échéance 50 ms)</span>
    </div>
  );
}
