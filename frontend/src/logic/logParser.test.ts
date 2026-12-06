import { describe, expect, it } from 'vitest';
import { eventEntries, parseLine, parseLog } from './logParser';

describe('analyse des journaux', () => {
  it('ligne « @ts NŒUD message »', () => {
    const e = parseLine('@4062601818304 C decision TU701 porte=G18 risque_porte=0.229 priorite=0.229 mode=ai reponse_ms=50.5');
    expect(e).not.toBeNull();
    expect(e!.ts).toBe(4062601818304);
    expect(e!.node).toBe('C');
    expect(e!.stage).toBe('decision');
    expect(e!.data).toMatchObject({ kind: 'decision', flight: 'TU701', gate: 'G18', gateRisk: 0.229, resp: 50.5 });
  });
  it('ligne du dépôt « ts|noeud|ev|etape|details »', () => {
    const e = parseLine('102319764009|C|102163427|decision|TU701 porte=G18 risque_porte=0.229 priorite=0.229 mode=ai reponse_ms=156.3');
    expect(e).toMatchObject({ ts: 102319764009, node: 'C', ev: 102163427, stage: 'decision' });
    expect(e!.data).toMatchObject({ kind: 'decision', gate: 'G18', resp: 156.3 });
    expect(parseLine('1|C|7|decision|TU702 porte=bus risque_porte=0.000 priorite=0.003 mode=ai reponse_ms=356.3')!.data)
      .toMatchObject({ gate: 'bus' });
  });
  it('événements injectés et échéances', () => {
    expect(parseLine('5|INJ|9|inject|GATE_EVENT G12 down')!.data).toEqual({ kind: 'gate', gate: 'G12', state: 'down' });
    expect(parseLine('5|A|9|recv|DELAY_EVENT TU701 25')!.data).toEqual({ kind: 'delay', flight: 'TU701', minutes: 25 });
    expect(parseLine('5|A|9|recv|QUEUE_EVENT 150')!.data).toEqual({ kind: 'queue', people: 150 });
    expect(parseLine('5|C|9|ALERTE|resp_ms=0.122;D_ms=50;respectee')!.data).toEqual({ kind: 'deadline', resp: 0.122, D: 50, ok: true });
    expect(parseLine('5|C|9|T4_portes|resp_ms=120.0;D_ms=100;depassee')!.data).toMatchObject({ ok: false });
  });
  it('lignes illisibles ignorées, lignes périodiques écartées de la chronologie', () => {
    expect(parseLine('')).toBeNull();
    expect(parseLine('du texte')).toBeNull();
    const all = parseLog(['3|C|0|T5_decision|resp_ms=0.1;D_ms=50;respectee', '1|INJ|42|inject|QUEUE_EVENT 150', '2|A|42|recv|QUEUE_EVENT 150'].join('\n'));
    expect(all.map((e) => e.ts)).toEqual([1, 2, 3]);
    expect(eventEntries(all).map((e) => e.stage)).toEqual(['inject', 'recv']);
  });
});
