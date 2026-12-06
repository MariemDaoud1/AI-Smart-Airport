// Réseau des nœuds : chaque message traverse le lien qui l'achemine, au rythme de la lecture.
import type { LogEntry } from '../logic/logParser';

const POS: Record<string, [number, number]> = { INJ: [70, 70], A: [300, 70], B: [560, 30], C: [560, 115] };
const ROLE: Record<string, string> = { INJ: 'inject', A: 'Vols (C)', B: 'IA (Python)', C: 'Décision (C)' };
const LINK: Record<string, [string, string]> = {
  inject: ['INJ', 'A'], predict_req: ['A', 'B'], predict: ['B', 'A'], risk: ['B', 'A'], decision_req: ['A', 'C'],
};
const TRAVEL = 60; // ms simulées de trajet affiché

export function NodeNet({ entries, now, t0 }: { entries: LogEntry[]; now: number; t0: number }) {
  const ms = (e: LogEntry) => (e.ts - t0) / 1e6;
  const live = entries.filter((e) => { const d = now - ms(e); return d >= 0 && d < TRAVEL + 120; });
  const flash = (node: string) => live.some((e) => e.node === node && (e.stage === 'decision' || e.stage === 'ALERTE') && now - ms(e) < 180);
  const alert = live.some((e) => e.stage === 'ALERTE' && now - ms(e) < 220);
  return (
    <svg viewBox="0 0 640 165" role="img" aria-label="Messages entre l'injecteur et les nœuds A, B et C">
      <style>{`.nn-l{font:700 22px var(--f-sign);fill:var(--papier)} .nn-r{font:500 12px var(--f-text);fill:var(--papier-3)}`}</style>
      {[['INJ', 'A'], ['A', 'B'], ['A', 'C']].map(([a, b]) => (
        <line key={a + b} x1={POS[a][0]} y1={POS[a][1]} x2={POS[b][0]} y2={POS[b][1]} stroke="var(--papier)" strokeOpacity="0.18" strokeWidth="2" />
      ))}
      {live.map((e, i) => {
        const l = LINK[e.stage];
        if (!l) return null;
        const u = Math.min(1, (now - ms(e)) / TRAVEL);
        if (u >= 1) return null;
        const [a, b] = [POS[l[0]], POS[l[1]]];
        return <circle key={i} cx={a[0] + (b[0] - a[0]) * u} cy={a[1] + (b[1] - a[1]) * u} r="6" fill="var(--signal)" />;
      })}
      {Object.entries(POS).map(([n, [x, y]]) => (
        <g key={n} transform={`translate(${x}, ${y})`}>
          <rect x="-46" y="-20" width="92" height="40" rx="6"
            fill={n === 'C' && alert ? 'var(--bordeaux)' : flash(n) ? 'var(--signal)' : 'var(--vin)'} stroke="var(--papier)" strokeOpacity="0.2" />
          <text textAnchor="middle" y="8" className="nn-l" fill={flash(n) && !(n === 'C' && alert) ? 'var(--nuit)' : undefined}
            style={flash(n) && !(n === 'C' && alert) ? { fill: 'var(--nuit)' } : undefined}>{n}</text>
          <text textAnchor="middle" y="36" className="nn-r">{ROLE[n]}</text>
        </g>
      ))}
    </svg>
  );
}
