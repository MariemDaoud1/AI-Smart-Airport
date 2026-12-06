// Salle de contrôle : plan du terminal, tableau à palettes, ressources, réseau des nœuds, commandes.
import { useEffect, useMemo, useState } from 'react';
import { Board } from '../components/Board';
import { NodeNet } from '../components/NodeNet';
import { Resources } from '../components/Resources';
import { TerminalMap } from '../components/TerminalMap';
import { flightsFor } from '../logic/data';
import { POLICIES, SCENARIOS, simulate, type InjectEvent } from '../logic/engine';
import type { LogEntry } from '../logic/logParser';
import { usePlayback } from '../logic/playback';
import { stateAt } from '../logic/state';
import type { BridgeCommand, BridgeStatus } from '../live/bridge';

export interface SimSetup { policy: string; scenario: string; events: InjectEvent[]; six: boolean }

const MEASURED_INJECTS: { label: string; make: (at: number) => InjectEvent }[] = [
  { label: 'Panne de G12', make: (at) => ({ at, kind: 'gate', gate: 'G12', state: 'down' }) },
  { label: 'TU701 retardé de 25 min', make: (at) => ({ at, kind: 'delay', flight: 'TU701', minutes: 25 }) },
  { label: 'File de 150 personnes', make: (at) => ({ at, kind: 'queue', people: 150 }) },
];

export function Control({ mode, setup, setSetup, bridge }: {
  mode: 'sim' | 'direct';
  setup: SimSetup; setSetup: (s: SimSetup) => void;
  bridge: { status: BridgeStatus; entries: LogEntry[]; info: string; send: (c: BridgeCommand) => void };
}) {
  const sim = useMemo(() => simulate({ six: setup.six, policy: POLICIES[setup.policy], events: setup.events }), [setup]);
  const entries = mode === 'sim' ? sim.entries : bridge.entries;
  const t0 = mode === 'sim' ? 0 : entries[0]?.ts ?? 0;
  const endMs = entries.length ? (entries[entries.length - 1].ts - t0) / 1e6 + 900 : 0;
  const marks = useMemo(() => entries.map((e) => (e.ts - t0) / 1e6), [entries, t0]);
  const pb = usePlayback(endMs, marks, { follow: mode === 'direct' });
  const [err, setErr] = useState<string>();
  useEffect(() => { pb.seek(0); pb.setPlaying(true); setErr(undefined); pb.setSpeed(mode === 'direct' ? 1 : 0.2); }, [setup.scenario, setup.policy, setup.six, mode]); // eslint-disable-line
  // mode direct : l'horloge suit le temps réel depuis la première ligne reçue
  const empty = entries.length === 0;
  useEffect(() => { if (mode === 'direct') pb.seek(0); }, [empty, mode]); // eslint-disable-line
  const now = pb.now;
  const flights = flightsFor(setup.six);
  const state = stateAt(flights, entries, t0 + now * 1e6);
  const evMs = state.lastEvent ? (state.lastEvent.ts - t0) / 1e6 : undefined;

  const inject = (make: (at: number) => InjectEvent) => {
    const last = setup.events.length ? Math.max(...setup.events.map((e) => e.at)) : -Infinity;
    const at = Math.max(Math.ceil(pb.now / 100) * 100, last + 1000);
    const events = [...setup.events, make(at)];
    const test = simulate({ six: setup.six, policy: POLICIES[setup.policy], events });
    if (test.error) { setErr(test.error); return; }
    setErr(undefined);
    setSetup({ ...setup, scenario: 'libre', events });
    pb.seek(Math.max(pb.now, at - 200));
    pb.setPlaying(true);
  };

  const [dFlight, setDFlight] = useState('TU701');
  const [dMin, setDMin] = useState(25);
  const [dGate, setDGate] = useState('G12');
  const [dQueue, setDQueue] = useState(150);

  return (
    <div className="control">
      <div className="map-wrap">
        <TerminalMap state={state} now={now} eventAgeMs={evMs !== undefined ? now - evMs : undefined} />
      </div>
      <aside className="side">
        <section className="panel">
          <h2>Départs et décisions{mode === 'sim' && <span className="tag-sim">durées simulées</span>}</h2>
          <Board state={state} />
          <p className="note">Risque de rater la correspondance pour chaque porte candidate, en jaune la meilleure. Les risques viennent des réponses réelles du nœud B.</p>
        </section>
        <section className="panel">
          <h2>Ressources partagées</h2>
          <Resources state={state} />
        </section>
      </aside>
      <div className="dock">
        <section className="panel net">
          <h2>Messages entre les nœuds</h2>
          <NodeNet entries={entries} now={now} t0={t0} />
        </section>
        <section className="panel controls">
          <div className="row">
            <label htmlFor="pol">Politique de C</label>
            <div className="seg" id="pol" role="group" aria-label="Politique du nœud C">
              {Object.keys(POLICIES).map((p) => (
                <button key={p} aria-pressed={setup.policy === p} onClick={() => {
                  setSetup({ ...setup, policy: p });
                  if (mode === 'direct') bridge.send({ cmd: 'start', policy: p, six: setup.six });
                }}>{p}</button>
              ))}
            </div>
          </div>
          {mode === 'sim' ? (<>
            <div className="row">
              <label htmlFor="sc">Scénario</label>
              <select id="sc" className="field" value={setup.scenario}
                onChange={(e) => { const s = SCENARIOS[e.target.value]; if (s) setSetup({ ...setup, scenario: e.target.value, events: s.events, six: s.six }); }}>
                {Object.entries(SCENARIOS).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
                {setup.scenario === 'libre' && <option value="libre">Événements injectés à la main</option>}
              </select>
              <button className="btn" onClick={() => setSetup({ ...setup, scenario: 'vide', events: [] })}>Repartir de zéro</button>
            </div>
            <div className="row">
              <label>Injecter</label>
              {MEASURED_INJECTS.map((m) => <button key={m.label} className="btn" onClick={() => inject(m.make)}>{m.label}</button>)}
            </div>
            <div className="row">
              <label>Lecture</label>
              <button className="btn primary" onClick={() => pb.setPlaying(!pb.playing)}>{pb.playing ? 'Pause' : 'Lire'}</button>
              <button className="btn" onClick={() => { pb.seek(0); pb.setPlaying(true); }}>Rejouer</button>
              <div className="seg" role="group" aria-label="Vitesse de lecture">
                {[[0.05, '×1/20'], [0.2, '×1/5'], [1, 'temps réel']].map(([v, l]) => (
                  <button key={l} aria-pressed={pb.speed === v} onClick={() => pb.setSpeed(v as number)}>{l}</button>
                ))}
              </div>
              <span className="clock" aria-live="off">t = {Math.round(now)} ms</span>
            </div>
            {err && <p className="err" role="alert">{err}</p>}
            <p className="note">Mode simulation : la logique des nœuds A et C tourne dans le navigateur. Seuls les événements déjà mesurés sont proposés, pour ne jamais inventer de risque.</p>
          </>) : (<>
            <div className="row">
              <label>Nœuds</label>
              <button className="btn primary" disabled={bridge.status !== 'connecte'} onClick={() => bridge.send({ cmd: 'start', policy: setup.policy, six: setup.six })}>Démarrer B, C et A</button>
              <button className="btn" disabled={bridge.status !== 'connecte'} onClick={() => bridge.send({ cmd: 'stop' })}>Arrêter</button>
              <label style={{ minWidth: 0 }}><input type="checkbox" checked={setup.six} onChange={(e) => setSetup({ ...setup, six: e.target.checked })} /> 6 vols</label>
            </div>
            <div className="row">
              <label>Retard</label>
              <select className="field" value={dFlight} onChange={(e) => setDFlight(e.target.value)}>
                {flights.map((f) => <option key={f.id}>{f.id}</option>)}
              </select>
              <input className="field" type="number" min={0} value={dMin} onChange={(e) => setDMin(+e.target.value)} aria-label="minutes" />
              <button className="btn" onClick={() => bridge.send({ cmd: 'inject', args: ['delay', dFlight, String(dMin)] })}>Envoyer</button>
            </div>
            <div className="row">
              <label>Porte</label>
              <select className="field" value={dGate} onChange={(e) => setDGate(e.target.value)}>{['G12', 'G15', 'G18'].map((g) => <option key={g}>{g}</option>)}</select>
              <button className="btn danger" onClick={() => bridge.send({ cmd: 'inject', args: ['gate', dGate, 'down'] })}>Panne</button>
              <button className="btn" onClick={() => bridge.send({ cmd: 'inject', args: ['gate', dGate, 'up'] })}>Réparée</button>
            </div>
            <div className="row">
              <label>File</label>
              <input className="field" type="number" min={0} value={dQueue} onChange={(e) => setDQueue(+e.target.value)} aria-label="personnes" />
              <button className="btn" onClick={() => bridge.send({ cmd: 'inject', args: ['queue', String(dQueue)] })}>Envoyer</button>
            </div>
            <p className="note">Mode direct ({ { off: 'déconnecté', connexion: 'connexion…', connecte: 'connecté', erreur: 'passerelle injoignable : lancez python bridge/gateway.py' }[bridge.status] }) : les vrais nœuds tournent, chaque ligne du journal arrive ici. {bridge.info}</p>
          </>)}
        </section>
      </div>
    </div>
  );
}
