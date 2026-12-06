import { describe, expect, it } from 'vitest';
import { SETS, simulate, missesByTask } from './sched';

// Valeurs attendues : results/sched_sim.txt (py/sched_sim.py, exécuté par É4)
const count = (set: string, pol: 'RM' | 'DM' | 'EDF', scale = 1) => simulate(SETS[set].tasks, pol, { scale }).misses.length;

describe('simulateur RM / DM / EDF (portage de py/sched_sim.py)', () => {
  it('base : aucun dépassement, réponses 5, 15 et 40 ms sous RM', () => {
    for (const p of ['RM', 'DM', 'EDF'] as const) expect(count('base', p)).toBe(0);
    expect(simulate(SETS.base.tasks, 'RM').maxResp).toEqual({ T1: 5, T2: 15, T3: 40 });
  });
  it('rm_vs_edf : T2 manque son échéance sous RM, aucun dépassement sous EDF', () => {
    expect(missesByTask(simulate(SETS.rm_vs_edf.tasks, 'RM').misses)).toEqual({ T2: 1 });
    expect(count('rm_vs_edf', 'DM')).toBe(1);
    expect(count('rm_vs_edf', 'EDF')).toBe(0);
  });
  it('rm_vs_dm : RM échoue, DM réussit', () => {
    expect(missesByTask(simulate(SETS.rm_vs_dm.tasks, 'RM').misses)).toEqual({ T2: 1 });
    expect(count('rm_vs_dm', 'DM')).toBe(0);
    expect(count('rm_vs_dm', 'EDF')).toBe(0);
  });
  it('nœuds A et C : aucun dépassement sous les trois politiques', () => {
    for (const p of ['RM', 'DM', 'EDF'] as const) { expect(count('noeud_A', p)).toBe(0); expect(count('noeud_C', p)).toBe(0); }
  });
  it('un seul CPU (U = 1,41) : 7 / 7 / 41 dépassements', () => {
    expect(missesByTask(simulate(SETS.un_seul_cpu.tasks, 'RM').misses)).toEqual({ T2_files: 2, T3_ia: 5 });
    expect(count('un_seul_cpu', 'DM')).toBe(7);
    expect(missesByTask(simulate(SETS.un_seul_cpu.tasks, 'EDF').misses))
      .toEqual({ T1_vols: 9, T2_files: 2, T3_ia: 4, T4_portes: 9, T5_decision: 17 });
  });
  it('étude de charge sur base (C × 2 ; × 2,5 ; × 3)', () => {
    const row = (s: number) => [count('base', 'RM', s), count('base', 'DM', s), count('base', 'EDF', s)];
    expect(row(1.5)).toEqual([0, 0, 0]);
    expect(row(2)).toEqual([1, 1, 2]);
    expect(row(2.5)).toEqual([3, 3, 4]);
    expect(row(3)).toEqual([3, 3, 6]);
  });
  it('base + 5 événements simultanés (C = 8, D = 40) : T1 manque 3 échéances sous EDF, aucune sous RM', () => {
    const burst = { count: 5, C: 8, D: 40, at: 0 };
    const rm = missesByTask(simulate(SETS.base.tasks, 'RM', { burst }).misses);
    const edf = missesByTask(simulate(SETS.base.tasks, 'EDF', { burst }).misses);
    expect(rm.T1 ?? 0).toBe(0);
    expect(edf.T1).toBe(3);               // T1 manque 3 échéances sous EDF
  });
});
