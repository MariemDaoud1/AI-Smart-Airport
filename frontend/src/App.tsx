import { useMemo, useState } from 'react';
import { POLICIES, SCENARIOS, simulate } from './logic/engine';
import { useBridge } from './live/bridge';
import { Control, type SimSetup } from './views/Control';
import { Compare } from './views/Compare';
import { Chronology } from './views/Chronology';
import { Scheduling } from './views/Scheduling';

const TABS = [
  ['control', 'Salle de contrôle'], ['compare', 'Comparer'], ['chrono', 'Chronologie'], ['sched', 'Ordonnancement'],
] as const;
type Tab = (typeof TABS)[number][0];

export function App() {
  const initial = (new URLSearchParams(location.search).get('vue') as Tab) || 'control';
  const [tab, setTab] = useState<Tab>(TABS.some(([k]) => k === initial) ? initial : 'control');
  const [mode, setMode] = useState<'sim' | 'direct'>('sim');
  const [setup, setSetup] = useState<SimSetup>({ policy: 'ai', scenario: 'prof', events: SCENARIOS.prof.events, six: false });
  const bridge = useBridge(mode === 'direct');
  const simEntries = useMemo(() => simulate({ six: setup.six, policy: POLICIES[setup.policy], events: setup.events }).entries, [setup]);

  return (
    <>
      <header className="top">
        <div className="brand"><b>AI Smart Airport</b><span>correspondances critiques, TU701 vers TU812</span></div>
        <nav className="tabs" role="tablist" aria-label="Écrans">
          {TABS.map(([k, l]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>
          ))}
        </nav>
        <div className="mode">
          <span>Mode</span>
          <div className="seg" role="group" aria-label="Mode de fonctionnement">
            <button aria-pressed={mode === 'sim'} onClick={() => setMode('sim')}>Simulation</button>
            <button aria-pressed={mode === 'direct'} onClick={() => setMode('direct')}>Direct</button>
          </div>
        </div>
      </header>
      <main role="tabpanel" style={{ height: tab === 'control' ? 'calc(100% - 3.4rem)' : undefined }}>
        {tab === 'control' && <Control mode={mode} setup={setup} setSetup={setSetup} bridge={bridge} />}
        {tab === 'compare' && <Compare />}
        {tab === 'chrono' && <Chronology simEntries={simEntries} liveEntries={bridge.entries} />}
        {tab === 'sched' && <Scheduling />}
      </main>
    </>
  );
}
