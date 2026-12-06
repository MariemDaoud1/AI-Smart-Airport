// Plan schématique du terminal, de nuit : postes avion G15, G12, G18, couloir, contrôle de sécurité,
// porte de correspondance B7, zone des bus. Les distances affichées sont celles de c/node_a.c ;
// le plan n'est pas à l'échelle.
import { useMemo } from 'react';
import { BUS_POOL, GATES, type GateName } from '../logic/data';
import type { AirportState } from '../logic/state';
import { prefersReducedMotion } from '../logic/playback';

const GX: Record<GateName, number> = { G15: 200, G12: 420, G18: 640 };
const CORR_Y = 352, SIGN_Y = 304, B7_X = 900, SEC_X = 790;
const TAXI_Y = 52;

function Plane({ code, faded }: { code: string; faded?: boolean }) {
  return (
    <g opacity={faded ? 0.55 : 1}>
      <path d="M0,-55 C6,-55 7,-45 7,-35 L7,45 C7,52 3,58 0,60 C-3,58 -7,52 -7,45 L-7,-35 C-7,-45 -6,-55 0,-55Z" fill="var(--papier)" />
      <path d="M7,-2 L54,-20 L54,-11 L7,16Z M-7,-2 L-54,-20 L-54,-11 L-7,16Z M5,-44 L22,-56 L22,-50 L5,-36Z M-5,-44 L-22,-56 L-22,-50 L-5,-36Z" fill="var(--papier)" opacity="0.82" />
      <text y="-66" textAnchor="middle" className="map-code">{code}</text>
    </g>
  );
}

/** Chemin passager : du poste au couloir, puis le long du couloir jusqu'à B7 (via le contrôle). */
const pathFor = (g: GateName) => `M${GX[g]},${SIGN_Y + 18} L${GX[g]},${CORR_Y} L${B7_X},${CORR_Y} L${B7_X},${SIGN_Y + 18}`;
const pathLen = (g: GateName) => (CORR_Y - SIGN_Y - 18) * 2 + (B7_X - GX[g]);
function pointOn(g: GateName, u: number) {
  const a = CORR_Y - SIGN_Y - 18, b = B7_X - GX[g], L = pathLen(g);
  let d = u * L;
  if (d < a) return [GX[g], SIGN_Y + 18 + d];
  d -= a;
  if (d < b) return [GX[g] + d, CORR_Y];
  d -= b;
  return [B7_X, CORR_Y - d];
}

export function TerminalMap({ state, now, focus = 'TU701', compact = false, eventAgeMs }: {
  state: AirportState; now: number; focus?: string; compact?: boolean; eventAgeMs?: number;
}) {
  const still = useMemo(prefersReducedMotion, []);
  const atGate = new Map<string, GateName>();
  for (const g of GATES) if (state.gates[g].status === 'occupee' && state.gates[g].owner) atGate.set(state.gates[g].owner!, g);
  const holding = state.order.filter((id) => !atGate.has(id));
  const queueDots = Math.min(40, Math.round(state.queue / 5));
  const busSlots = [...state.busesInUse.flatMap((b) => Array.from({ length: b.buses }, () => b.flight))];
  const ev = state.lastEvent?.data;
  const pulse = eventAgeMs !== undefined && eventAgeMs >= 0 && eventAgeMs < 1400 && !still;
  const pulseAt: [number, number] | null = !ev ? null
    : ev.kind === 'gate' ? [GX[ev.gate], SIGN_Y]
    : ev.kind === 'queue' ? [SEC_X, 440]
    : ev.kind === 'delay' ? (atGate.has(ev.flight) ? [GX[atGate.get(ev.flight)!], 190] : [930 - Math.max(0, holding.indexOf(ev.flight)) * 92, TAXI_Y])
    : null;

  return (
    <svg viewBox="0 0 1000 600" role="img" aria-label={`Plan du terminal. ${GATES.map((g) => `${g} ${state.gates[g].status === 'hs' ? 'hors service' : state.gates[g].owner ? `occupée par ${state.gates[g].owner}` : 'libre'}`).join(', ')}.`}>
      <defs>
        <pattern id="hatch" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="10" height="10" fill="var(--bordeaux)" /><line x1="0" y1="0" x2="0" y2="10" stroke="var(--nuit)" strokeWidth="4" />
        </pattern>
      </defs>
      <style>{`.map-code{font:600 15px var(--f-data);fill:var(--papier)} .map-s{font:500 13px var(--f-text);fill:var(--papier-2)} .map-sign{font:700 22px var(--f-sign)} .map-dist{font:600 13px var(--f-data);fill:var(--signal)}`}</style>

      {/* voie de circulation : ligne axiale jaune, avions en attente de poste */}
      <line x1="40" x2="960" y1={TAXI_Y} y2={TAXI_Y} stroke="var(--signal)" strokeOpacity="0.35" strokeWidth="2" strokeDasharray="14 10" />
      {!compact && <text x="44" y={TAXI_Y - 12} className="map-s">Voie de circulation, vols en attente de poste</text>}
      {holding.map((id, i) => {
        const x = 930 - i * 92;
        const bus = state.flights[id].decision?.gate === 'bus' && !state.flights[id].pending;
        return (
          <g key={id}>
            <g style={{ transform: `translate(${x}px, ${TAXI_Y}px) rotate(-90deg) scale(0.42)`, transition: 'transform .9s ease' }}>
              <Plane code="" faded={bus} />
            </g>
            <text x={x} y={TAXI_Y + 42} textAnchor="middle" className="map-code" fontSize="13" fill={bus ? 'var(--papier-3)' : undefined}>{id}</text>
          </g>
        );
      })}

      {/* postes avion */}
      {GATES.map((g) => {
        const st = state.gates[g];
        const x = GX[g];
        return (
          <g key={g}>
            <line x1={x} x2={x} y1={TAXI_Y + 58} y2={SIGN_Y - 20} stroke={st.status === 'hs' ? 'var(--bordeaux)' : 'var(--signal)'} strokeOpacity={st.status === 'hs' ? 1 : 0.45} strokeWidth="2" />
            {st.status === 'hs' && <rect x={x - 62} y={110} width="124" height="160" fill="url(#hatch)" opacity="0.55" rx="4" />}
            {st.status === 'occupee' && st.owner && (
              <g style={{ transform: `translate(${x}px, 190px)`, transition: 'transform .9s ease' }}><Plane code={st.owner} /></g>
            )}
            <rect x={x - 40} y={SIGN_Y - 16} width="80" height="32" rx="3"
              fill={st.status === 'hs' ? 'var(--bordeaux)' : st.status === 'occupee' ? 'var(--signal)' : 'var(--nuit)'}
              stroke={st.status === 'libre' ? 'var(--signal)' : 'none'} strokeWidth="2" />
            <text x={x} y={SIGN_Y + 8} textAnchor="middle" className="map-sign"
              fill={st.status === 'occupee' ? 'var(--nuit)' : st.status === 'hs' ? 'var(--papier)' : 'var(--signal)'}>{g}</text>
            {!compact && <text x={x} y={SIGN_Y - 26} textAnchor="middle" className="map-s">{st.status === 'hs' ? 'Hors service' : st.status === 'libre' ? 'Libre' : ''}</text>}
          </g>
        );
      })}

      {/* terminal et couloir */}
      <rect x="60" y={SIGN_Y + 18} width="900" height="70" fill="var(--vin)" rx="6" />
      <line x1="80" x2="940" y1={CORR_Y} y2={CORR_Y} stroke="var(--papier)" strokeOpacity="0.14" strokeWidth="14" strokeLinecap="round" />
      {!compact && <text x="74" y={SIGN_Y + 80} className="map-s">Couloir du terminal</text>}

      {/* contrôle de sécurité : files de passagers */}
      {[0, 1, 2, 3].map((i) => <line key={i} x1={SEC_X - 18 + i * 12} x2={SEC_X - 18 + i * 12} y1={CORR_Y - 22} y2={CORR_Y + 22} stroke="var(--papier)" strokeOpacity="0.5" strokeWidth="2" />)}
      {Array.from({ length: queueDots }, (_, i) => {
        const row = Math.floor(i / 10), col = row % 2 ? 9 - (i % 10) : i % 10;
        return <circle key={i} cx={SEC_X - 70 + col * 15} cy={420 + row * 16} r="4" fill="var(--papier)" opacity="0.75" />;
      })}
      <text x={SEC_X - 74} y={500} className="map-s">Contrôle de sécurité</text>
      <text x={SEC_X - 74} y={518} className="map-code" fontSize="13">{state.queue} pers., {state.secWait.toFixed(1)} min</text>

      {/* porte de correspondance B7 */}
      <rect x={B7_X - 34} y={SIGN_Y - 16} width="68" height="32" rx="3" fill="var(--papier)" />
      <text x={B7_X} y={SIGN_Y + 8} textAnchor="middle" className="map-sign" fill="var(--nuit)">B7</text>
      {!compact && <text x={B7_X} y={SIGN_Y - 26} textAnchor="middle" className="map-s">TU812, 11 h 15</text>}

      {/* chemins passagers des vols placés en porte */}
      {[...atGate.entries()].map(([id, g]) => {
        const f = state.flights[id];
        const hot = id === focus;
        const n = Math.max(2, Math.min(8, Math.ceil(f.nconn / 5)));
        return (
          <g key={`p-${id}`}>
            <path d={pathFor(g)} fill="none" stroke="var(--signal)" strokeWidth={hot ? 4 : 2} strokeOpacity={hot ? 0.95 : 0.4} strokeDasharray={hot ? undefined : '6 6'} />
            {!compact && <text x={GX[g] + 8} y={CORR_Y + 30} className="map-dist">{f.dist[g]} m</text>}
            {Array.from({ length: n }, (_, i) => {
              const u = still ? (i + 0.5) / n : ((now / 1000) * 0.18 + i / n) % 1;
              const [cx, cy] = pointOn(g, u);
              return <circle key={i} cx={cx} cy={cy} r={hot ? 4.5 : 3.5} fill="var(--signal)" />;
            })}
          </g>
        );
      })}

      {/* zone des bus (pool simulé) */}
      <text x="74" y="452" className="map-s">Zone des bus</text>
      {Array.from({ length: BUS_POOL }, (_, i) => (
        <g key={i} transform={`translate(${74 + i * 96}, 466)`}>
          <rect width="84" height="38" rx="5" fill={busSlots[i] ? 'var(--vin)' : 'none'} stroke={busSlots[i] ? 'var(--signal)' : 'var(--papier)'} strokeOpacity={busSlots[i] ? 1 : 0.25} />
          <text x="42" y="24" textAnchor="middle" className="map-code" fontSize="13" fill={busSlots[i] ? 'var(--signal)' : 'var(--papier-3)'}>{busSlots[i] ?? `bus ${i + 1}`}</text>
        </g>
      ))}
      {state.busWaiting.length > 0 && (
        <text x="74" y="530" className="map-code" fontSize="13" fill="var(--papier)">
          En attente d'un bus : {state.busWaiting.map((w) => `${w.flight} (${w.buses})`).join(', ')}
        </text>
      )}

      {/* signal d'événement : un anneau qui s'élargit là où il arrive */}
      {pulse && pulseAt && (
        <circle cx={pulseAt[0]} cy={pulseAt[1]} r={18 + (eventAgeMs! / 1400) * 90} fill="none"
          stroke={ev?.kind === 'gate' && ev.state === 'down' ? 'var(--bordeaux)' : 'var(--signal)'} strokeWidth="3" opacity={1 - eventAgeMs! / 1400} />
      )}
    </svg>
  );
}
