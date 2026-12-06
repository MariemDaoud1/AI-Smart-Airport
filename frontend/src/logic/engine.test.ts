import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { POLICIES, SCENARIOS, decisionsOf, simulate } from './engine';
import { flightsFor } from './data';
import { eventEntries, parseLog } from './logParser';
import { busesFree, semTokens, stateAt } from './state';

const run = (sc: keyof typeof SCENARIOS, pol: keyof typeof POLICIES) =>
  simulate({ six: SCENARIOS[sc].six, policy: POLICIES[pol], events: SCENARIOS[sc].events });
const firstEvent = (r: ReturnType<typeof run>) => decisionsOf(r.entries, 1).map((d) => `${d.flight}->${d.gate}`);

describe('scénario de référence (panne de G12, 3 vols, 2 portes)', () => {
  it('fixed : TU702 → G15, TU703 → G18, TU701 → bus', () => {
    expect(firstEvent(run('reference', 'fixed'))).toEqual(['TU702->G15', 'TU703->G18', 'TU701->bus']);
  });
  it('ai : TU701 → G18, TU703 → G15, TU702 → bus', () => {
    expect(firstEvent(run('reference', 'ai'))).toEqual(['TU701->G18', 'TU703->G15', 'TU702->bus']);
  });
  it('ai first : TU701 → G15 (première porte libre)', () => {
    expect(firstEvent(run('reference', 'ai first'))[0]).toBe('TU701->G15');
  });
  it('sémaphore des portes : 0 jeton après la décision, G12 hors service', () => {
    const r = run('reference', 'ai');
    const s = stateAt(flightsFor(false), r.entries);
    expect(semTokens(s)).toBe(0);
    expect(s.gates.G12.status).toBe('hs');
    expect(s.gates.G18.owner).toBe('TU701');
  });
});

describe('démo du professeur et surcharge', () => {
  it('mêmes décisions que les exécutions réelles du 6 décembre', () => {
    for (const pol of ['fixed', 'ai', 'ai first'] as const) {
      const sim = decisionsOf(run('prof', pol).entries).map((d) => `${d.flight}->${d.gate}`);
      const file = pol === 'ai first' ? 'ai_first' : pol;
      const real = decisionsOf(eventEntries(parseLog(readFileSync(`src/data/runs/events_${file}.log`, 'utf8'))))
        .map((d) => `${d.flight}->${d.gate}`);
      expect(sim).toEqual(real);
    }
  });
  it('6 vols : l\'IA donne les portes aux deux vols les plus en danger (TU705, TU701)', () => {
    expect(firstEvent(run('double', 'ai')).slice(0, 2)).toEqual(['TU705->G15', 'TU701->G18']);
    const fixed = run('double', 'fixed');
    expect(firstEvent(fixed)).toEqual(['TU702->G15', 'TU703->G18', 'TU704->bus', 'TU705->bus', 'TU706->bus', 'TU701->bus']);
    // pool de bus simulé : 1 + 2 + 1 bus pris, TU701 (38 passagers) en demande 2, il en reste 1 : il attend
    const endEv1 = fixed.entries.filter((e) => e.ev === 1).at(-1)!.ts;
    const s = stateAt(flightsFor(true), fixed.entries, endEv1);
    expect(busesFree(s)).toBe(1);
    expect(s.busWaiting.map((b) => b.flight)).toEqual(['TU701']);
  });
  it('un cas jamais mesuré est refusé au lieu d\'être inventé', () => {
    const r = simulate({ six: false, policy: POLICIES.ai, events: [{ at: 0, kind: 'delay', flight: 'TU701', minutes: 30 }] });
    expect(r.error).toMatch(/non mesuré/);
  });
});
