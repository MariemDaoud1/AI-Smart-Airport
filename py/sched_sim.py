"""Simulateur RM / DM / EDF préemptif au pas de 1 ms (étape 6 du guide, É4).

Priorité : RM = plus petite période, DM = plus petite deadline relative,
EDF = plus petite deadline absolue, EDF_IA = EDF dont la deadline est avancée
selon le risque IA du job (lien ordonnancement <-> IA, avec É2).

Sorties : Gantt dans sim/, résumé texte dans results/sched_sim.txt.
Lancer depuis la racine :  python py/sched_sim.py
"""
import os
from math import gcd
from functools import reduce
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

# (nom, C, P, D) en ms
SETS = {
    # jeux du guide : 3 jeux x 3 politiques = les 9 Gantt demandés
    'base':      [('T1', 5, 20, 20), ('T2', 10, 50, 50), ('T3', 20, 100, 100)],
    'rm_vs_edf': [('T1', 2, 5, 5), ('T2', 4, 7, 7)],
    'rm_vs_dm':  [('T1', 2, 10, 10), ('T2', 4, 20, 5)],
}

# Nos propres tâches T1 à T5 (tableau du guide). Les sporadiques sont prises
# à leur inter-arrivée minimale (pire cas). Remplacer C par les WCET mesurés.
OURS = {
    'T1_vols':     (15, 100, 100),
    'T2_files':    (30, 500, 500),
    'T3_ia':       (80, 200, 200),
    'T4_portes':   (40, 100, 100),
    'T5_decision': (20, 50, 50),
}
def ours(*names):
    return [(n,) + OURS[n] for n in names]

OUR_SETS = {
    'noeud_A':     ours('T1_vols', 'T2_files'),                  # U = 0,21
    'noeud_C':     ours('T5_decision', 'T4_portes'),             # U = 0,80
    'un_seul_cpu': ours('T5_decision', 'T1_vols', 'T4_portes',   # U = 1,41 : surcharge,
                        'T3_ia', 'T2_files'),                    # argument pour la distribution
}

# ---------- Lien avec l'IA (É2) : risque réel par vol ----------
# Chaque job de T3/T4/T5 traite un vol (job k -> vol k mod N). Son risque vient
# du noeud B (PREDICT_REQ sur le port 5002), sinon du modèle chargé directement.
# T1 et T2 surveillent tout l'aéroport : pas de vol précis, risque fixe.
FLIGHT_TASKS = {'T3_ia', 'T4_portes', 'T5_decision'}
FIXED_RISK = {'T1_vols': 0.5, 'T2_files': 0.2}
FLIGHT_RISK = []           # rempli par load_risks()
BETA = 50                  # ms : avance de la deadline = BETA * risque


def load_flights(n=10, seed=7):
    """Scénario TU701 du cadrage + vols retardés (>= 15 min) tirés des paires réelles d'É1."""
    import csv, random
    with open('data/pairs.csv', encoding='utf-8') as f:
        rows = [r for r in csv.DictReader(f) if float(r['dep_delay_in']) >= 15]
    rng = random.Random(seed)
    out = [{'flight': 'TU701', 'delay_min': 22, 'time_left_min': 55, 'gate_distance_m': 480,
            'security_wait_min': 20, 'n_connecting': 38, 'elapsed_min': 120, 'hour_out': 12, 'dow': 2}]
    for i, r in enumerate(rng.sample(rows, n - 1)):
        out.append({'flight': 'TU%d' % (710 + i), 'delay_min': max(0, float(r['dep_delay_in'])),
                    'time_left_min': float(r['layover']), 'elapsed_min': float(r['elapsed_in']),
                    'hour_out': int(r['hour_out']), 'dow': int(r['dow']),
                    'gate_distance_m': rng.choice([300, 480, 750]),   # G15, G12, G18
                    'security_wait_min': rng.choice([10, 20, 30]),
                    'n_connecting': rng.randint(5, 40)})
    return out


def risk_from_node_b(flights, host='127.0.0.1', port=5002):
    """Interroge le noeud B. Renvoie (risques, rtt_ms, infer_ms) ou None si absent."""
    import socket, json, time
    try:
        s = socket.create_connection((host, port), timeout=2)
    except OSError:
        return None
    f = s.makefile('rwb')
    risks, rtt, inf = [], [], []
    for _ in range(20):                       # 20 tours : mesure de la communication
        for i, p in enumerate(flights):
            msg = {'id': i, 'type': 'PREDICT_REQ', 'origin': 'A', 'ts_ns': time.monotonic_ns(), 'payload': p}
            t0 = time.perf_counter()
            f.write((json.dumps(msg) + '\n').encode()); f.flush()
            ans = json.loads(f.readline())
            rtt.append((time.perf_counter() - t0) * 1000)
            inf.append(ans['payload']['infer_ms'])
            if len(risks) < len(flights):
                risks.append(ans['payload']['risk'])
    s.close()
    return risks, rtt, inf


def risk_direct(flights):
    import sys, joblib
    sys.path.insert(0, 'py')
    import world  # noqa: F401  (classe RiskModel nécessaire pour charger le modèle)
    m = joblib.load('py/model.joblib')
    return [round(m.risk([p['delay_min'], p['time_left_min'], p['elapsed_min'], p['hour_out'], p['dow']],
                         p['gate_distance_m'], p['security_wait_min'], p['n_connecting']), 3) for p in flights]


def load_risks(out):
    flights = load_flights()
    res = risk_from_node_b(flights)
    if res:
        risks, rtt, inf = res
        rtt.sort()
        comm = sorted(r - i for r, i in zip(rtt, inf))
        p99 = lambda v: v[int(0.99 * (len(v) - 1))]
        out('  source du risque : noeud B (port 5002), %d requêtes' % len(rtt))
        out('  aller-retour A->B->A : moyenne %.2f ms, p99 %.2f ms' % (sum(rtt) / len(rtt), p99(rtt)))
        out('  dont communication (aller-retour - inférence) : moyenne %.2f ms, p99 %.2f ms'
            % (sum(comm) / len(comm), p99(comm)))
    else:
        risks = risk_direct(flights)
        out('  source du risque : modèle chargé directement (noeud B absent)')
    FLIGHT_RISK[:] = risks
    for p, r in zip(flights, risks):
        out('  %s retard %3.0f min, correspondance %3.0f min, porte %d m -> risque %.3f'
            % (p['flight'], p['delay_min'], p['time_left_min'], p['gate_distance_m'], r))


def job_risk(task, k):
    if task in FLIGHT_TASKS and FLIGHT_RISK:
        return FLIGHT_RISK[k % len(FLIGHT_RISK)]
    return FIXED_RISK.get(task, 0.0)


KEYS = {
    'RM':     lambda j: (j['P'], j['rel']),
    'DM':     lambda j: (j['D'], j['rel']),
    'EDF':    lambda j: (j['dl'], j['rel']),
    'EDF_IA': lambda j: (j['dl'] - BETA * j['risk'], j['rel']),
}
CLASSIC = ['RM', 'DM', 'EDF']


def simulate(tasks, policy, scale=1.0, min_len=0):
    ts = [(n, max(1, round(c * scale)), p, d) for n, c, p, d in tasks]
    H = reduce(lambda a, b: a * b // gcd(a, b), [t[2] for t in ts])
    H *= max(1, -(-min_len // H))          # plusieurs hyperpériodes si demandé
    jobs, tl, misses = [], [], set()
    for t in range(H):
        for n, c, p, d in ts:
            if t % p == 0:
                jobs.append({'task': n, 'rel': t, 'rem': c, 'P': p, 'D': d, 'dl': t + d,
                             'risk': job_risk(n, t // p)})
        ready = [j for j in jobs if j['rem'] > 0]
        for j in ready:
            if t >= j['dl']:
                misses.add((j['task'], j['rel']))
        if not ready:
            tl.append(None)
            continue
        j = min(ready, key=KEYS[policy])
        j['rem'] -= 1
        tl.append(j['task'])
    for j in jobs:
        if j['rem'] > 0 and j['dl'] <= H:
            misses.add((j['task'], j['rel']))
    return tl, sorted(misses)


def gantt(tl, names, title, fn, misses=()):
    fig, ax = plt.subplots(figsize=(11, 1.5 + 0.5 * len(names)))
    for i, n in enumerate(names):
        segs, start = [], None
        for t, x in enumerate(tl + [None]):          # regroupe les ms consécutives
            if x == n and start is None:
                start = t
            elif x != n and start is not None:
                segs.append((start, t - start)); start = None
        ax.broken_barh(segs, (i - 0.4, 0.8))
        for task, rel in misses:                        # croix rouge = job en retard
            if task == n:
                ax.plot(rel, i, 'rx')
    ax.set_yticks(range(len(names))); ax.set_yticklabels(names)
    ax.set_xlabel('t (ms)'); ax.set_title(title); ax.grid(True, axis='x', alpha=0.3)
    fig.tight_layout(); fig.savefig(fn, dpi=120); plt.close(fig)


def weighted(misses):
    """Dépassements pondérés par le risque : rater une tâche à haut risque coûte plus."""
    return sum(job_risk(t, rel // OURS[t][1]) for t, rel in misses)


def high_risk(misses, thr=0.3):
    """Nombre de jobs ratés dont le vol a un risque >= thr."""
    return sum(1 for t, rel in misses if t in FLIGHT_TASKS and job_risk(t, rel // OURS[t][1]) >= thr)


def run_set(name, tasks, policies, out):
    U = sum(c / p for _, c, p, _ in tasks)
    out('== %s  U=%.2f' % (name, U))
    for pol in policies:
        tl, m = simulate(tasks, pol)
        per_task = {}
        for t, _ in m:
            per_task[t] = per_task.get(t, 0) + 1
        out('  %-6s dépassements: %3d  %s' % (pol, len(m), per_task if per_task else ''))
        gantt(tl, [t[0] for t in tasks], '%s - %s (U=%.2f)' % (name, pol, U),
              'sim/%s_%s.png' % (name, pol), m)


if __name__ == '__main__':
    os.makedirs('sim', exist_ok=True); os.makedirs('results', exist_ok=True)
    lines = []
    def out(s):
        print(s); lines.append(s)

    out('### Jeux du guide (9 Gantt)')
    for name, tasks in SETS.items():
        run_set(name, tasks, CLASSIC, out)

    out('\n### Nos tâches T1 à T5')
    for name, tasks in OUR_SETS.items():
        run_set(name, tasks, CLASSIC, out)

    out('\n### Étude de charge sur base (nombre de dépassements)')
    for s in [1, 1.5, 2, 2.5, 3]:
        res = {pol: len(simulate(SETS['base'], pol, s)[1]) for pol in CLASSIC}
        out('  C x%.1f -> %s' % (s, res))

    out('\n### EDF classique contre EDF guidée par l\'IA (mêmes tâches)')
    load_risks(out)
    out('  BETA=%d ms ; pondéré = somme des risques des jobs ratés ; haut risque = vols à risque >= 0,3' % BETA)
    for name in ['noeud_C', 'un_seul_cpu']:
        for s in [1, 1.1, 1.2, 1.3]:
            row = []
            for pol in ['EDF', 'EDF_IA']:
                tl, m = simulate(OUR_SETS[name], pol, s, min_len=2000)
                row.append('%s: %2d dép., pondéré %5.2f, haut risque %2d' % (pol, len(m), weighted(m), high_risk(m)))
                if s == 1:
                    gantt(tl, [t[0] for t in OUR_SETS[name]], '%s - %s' % (name, pol),
                          'sim/%s_%s.png' % (name, pol), m)
            out('  %-12s C x%.1f  %s' % (name, s, ' | '.join(row)))

    with open('results/sched_sim.txt', 'w', encoding='utf-8') as f:
        f.write('\n'.join(lines) + '\n')
