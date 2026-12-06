// Banc d'essai d'ordonnancement : RM, DM et EDF sur des tâches modifiables, avec diagramme de Gantt.
import { useMemo, useState } from 'react';
import { POLICIES, SETS, missesByTask, simulate, utilisation, type Burst, type Policy, type Task } from '../logic/sched';

function Gantt({ tasks, policy, burst, window }: { tasks: Task[]; policy: Policy; burst?: Burst; window: number }) {
  const out = useMemo(() => simulate(tasks, policy, { burst }), [tasks, policy, burst]);
  const names = [...tasks.map((t) => t.name), ...(burst && burst.count ? Array.from({ length: burst.count }, (_, i) => `E${i + 1}`) : [])];
  const H = Math.min(out.H, window);
  const W = 920, L = 96, rowH = 22, top = 8;
  const x = (t: number) => L + (t / H) * (W - L - 28);
  const segs: { task: string; a: number; b: number }[] = [];
  out.timeline.slice(0, H).forEach((task, t) => {
    if (!task) return;
    const last = segs.at(-1);
    if (last && last.task === task && last.b === t) last.b = t + 1; else segs.push({ task, a: t, b: t + 1 });
  });
  const per = missesByTask(out.misses);
  const height = top + names.length * rowH + 26;
  const step = H <= 120 ? 10 : H <= 400 ? 50 : 100;
  return (
    <div className="gantt">
      <h3>{policy}<small>{out.misses.length === 0 ? 'aucun dépassement' : `${out.misses.length} dépassement(s) : ${Object.entries(per).map(([k, v]) => `${k} ${v}`).join(', ')}`}</small>
        <small>pire réponse : {tasks.map((t) => `${t.name} ${out.maxResp[t.name] ?? '-'}`).join(', ')} ms</small></h3>
      <svg viewBox={`0 0 ${W} ${height}`} role="img" aria-label={`Diagramme de Gantt ${policy}, ${out.misses.length} dépassements`}>
        {Array.from({ length: Math.floor(H / step) + 1 }, (_, i) => i * step).map((t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={top} y2={height - 20} stroke="var(--papier)" strokeOpacity="0.08" />
            <text x={x(t)} y={height - 6} textAnchor="middle" style={{ font: '500 11px var(--f-data)', fill: 'var(--papier-3)' }}>{t}</text>
          </g>
        ))}
        {names.map((n, i) => (
          <text key={n} x={L - 8} y={top + i * rowH + 15} textAnchor="end" style={{ font: '500 12px var(--f-data)', fill: 'var(--papier-2)' }}>{n}</text>
        ))}
        {segs.map((s, i) => {
          const row = names.indexOf(s.task);
          return <rect key={i} x={x(s.a)} y={top + row * rowH + 3} width={Math.max(1, x(s.b) - x(s.a) - 0.5)} height={rowH - 6} rx="2"
            fill={s.task.startsWith('E') && burst?.count ? 'var(--papier-2)' : 'var(--signal)'} />;
        })}
        {out.misses.filter((m) => m.rel < H).map((m, i) => {
          const row = names.indexOf(m.task);
          const t = Math.min(H, m.rel + (tasks.find((k) => k.name === m.task)?.D ?? burst?.D ?? 0));
          return (
            <g key={i} transform={`translate(${x(t)}, ${top + row * rowH + rowH / 2})`}>
              <rect x="-6" y="-8" width="12" height="16" fill="var(--bordeaux)" stroke="var(--papier)" strokeWidth="1.5" />
              <title>{`${m.task} relâchée à ${m.rel} ms : échéance dépassée`}</title>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function Scheduling() {
  const [preset, setPreset] = useState('base');
  const [tasks, setTasks] = useState<Task[]>(SETS.base.tasks);
  const [burst, setBurst] = useState<Burst>({ count: 0, C: 8, D: 40, at: 0 });
  const load = (k: string) => { setPreset(k); setTasks(SETS[k].tasks.map((t) => ({ ...t }))); };
  const upd = (i: number, k: keyof Task, v: string) =>
    setTasks(tasks.map((t, j) => (j === i ? { ...t, [k]: k === 'name' ? v : Math.max(1, Math.round(+v || 1)) } : t)));
  const U = utilisation(tasks);
  const window = Math.min(1000, simulate(tasks, 'RM').H);

  return (
    <div className="page">
      <h1>Ordonnancement RM, DM, EDF</h1>
      <p className="lead">Le simulateur de py/sched_sim.py, au pas de 1 ms, recodé ici. Modifiez C, P et D ou ajoutez des événements simultanés : les trois diagrammes se recalculent. Un carré bordeaux marque une échéance dépassée.</p>
      <div className="sched">
        <div>
          <div className="row" style={{ marginBottom: '0.8rem' }}>
            <label htmlFor="preset">Jeu de tâches</label>
            <select id="preset" className="field" value={preset} onChange={(e) => load(e.target.value)}>
              {Object.entries(SETS).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
            </select>
          </div>
          <table className="tasks">
            <thead><tr><th>Tâche</th><th>C</th><th>P</th><th>D</th><th /></tr></thead>
            <tbody>
              {tasks.map((t, i) => (
                <tr key={i}>
                  <td><input className="name" value={t.name} aria-label="nom" onChange={(e) => upd(i, 'name', e.target.value)} /></td>
                  {(['C', 'P', 'D'] as const).map((k) => (
                    <td key={k}><input type="number" min={1} value={t[k]} aria-label={`${k} de ${t.name}`} onChange={(e) => upd(i, k, e.target.value)} /></td>
                  ))}
                  <td><button className="btn" aria-label={`Retirer ${t.name}`} onClick={() => setTasks(tasks.filter((_, j) => j !== i))}>×</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row" style={{ margin: '0.6rem 0 1.2rem' }}>
            <button className="btn" onClick={() => setTasks([...tasks, { name: `T${tasks.length + 1}`, C: 5, P: 50, D: 50 }])}>Ajouter une tâche</button>
            <span>U = {U.toFixed(2).replace('.', ',')}</span>
          </div>
          <h2 style={{ font: '600 var(--s1)/1.1 var(--f-sign)', margin: '0 0 0.5rem' }}>Événements simultanés</h2>
          <p className="note" style={{ color: 'var(--papier-3)', marginTop: 0 }}>Jobs sporadiques uniques, relâchés au même instant (pour RM, leur période est prise égale à D).</p>
          <div className="row">
            {(['count', 'C', 'D', 'at'] as const).map((k) => (
              <label key={k} style={{ minWidth: 0 }}>{{ count: 'nombre', C: 'C', D: 'D', at: 'à t =' }[k]}{' '}
                <input className="field" style={{ width: '4.2rem' }} type="number" min={0} value={burst[k]} onChange={(e) => setBurst({ ...burst, [k]: Math.max(0, Math.round(+e.target.value || 0)) })} />
              </label>
            ))}
          </div>
          <div className="row" style={{ marginTop: '0.6rem' }}>
            <button className="btn" onClick={() => { load('base'); setBurst({ count: 5, C: 8, D: 40, at: 0 }); }}>Exemple : base + 5 événements (C = 8, D = 40)</button>
          </div>
        </div>
        <div>
          {POLICIES.map((p) => <Gantt key={p} tasks={tasks} policy={p} burst={burst.count ? burst : undefined} window={window} />)}
          <p className="note" style={{ color: 'var(--papier-3)' }}>Fenêtre affichée : une hyperpériode ({window} ms){window === 1000 ? ', limitée à 1 000 ms' : ''}.</p>
        </div>
      </div>
    </div>
  );
}
