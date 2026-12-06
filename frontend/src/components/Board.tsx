// Tableau des départs à palettes : chaque caractère qui change bascule.
import { useRef } from 'react';
import type { AirportState } from '../logic/state';

function Flaps({ text, width, tone }: { text: string; width: number; tone?: 'signal' | 'danger' }) {
  const prev = useRef<string>(text);
  const ver = useRef<number[]>([]);
  const padded = text.padEnd(width).slice(0, width);
  const old = prev.current.padEnd(width).slice(0, width);
  for (let i = 0; i < width; i++) if (padded[i] !== old[i]) ver.current[i] = (ver.current[i] ?? 0) + 1;
  prev.current = text;
  return (
    <span className={`flaps ${tone ?? ''}`} aria-label={text.trim() || 'vide'}>
      {[...padded].map((c, i) => (
        <span key={`${i}-${ver.current[i] ?? 0}`} className={`flap ${ver.current[i] ? 'anim' : ''} ${c === ' ' ? 'blank' : ''}`} aria-hidden="true">
          {c === ' ' ? ' ' : c}
        </span>
      ))}
    </span>
  );
}

const pct = (r?: number) => (r === undefined ? '' : r >= 9 ? '' : `${Math.round(r * 100)}%`);

export function Board({ state, critical = 'TU701' }: { state: AirportState; critical?: string }) {
  return (
    <div className="board" role="table" aria-label="Vols en correspondance et décisions">
      <div className="board-row head" role="row">
        <span role="columnheader">Vol</span><span role="columnheader">Ret.</span><span role="columnheader">Corr.</span>
        <span role="columnheader">G15</span><span role="columnheader">G18</span><span role="columnheader">Décision</span>
      </div>
      {state.order.map((id) => {
        const f = state.flights[id];
        const d = f.decision;
        const dec = f.pending ? 'ATTENTE' : d ? (d.gate === 'bus' ? 'BUS' : d.gate) : '';
        const best = Math.min(f.risks.G15 ?? 9, f.risks.G18 ?? 9);
        return (
          <div className={`board-row ${id === critical ? 'critical' : ''}`} role="row" key={id}>
            <Flaps text={id} width={5} />
            <Flaps text={String(f.delay)} width={2} />
            <Flaps text={String(f.nconn)} width={2} />
            <Flaps text={pct(f.risks.G15)} width={3} tone={f.risks.G15 !== undefined && f.risks.G15 === best ? 'signal' : undefined} />
            <Flaps text={pct(f.risks.G18)} width={3} tone={f.risks.G18 !== undefined && f.risks.G18 === best ? 'signal' : undefined} />
            <Flaps text={dec} width={7} tone={d?.gate === 'bus' && !f.pending ? 'danger' : d && !f.pending ? 'signal' : undefined} />
          </div>
        );
      })}
    </div>
  );
}
