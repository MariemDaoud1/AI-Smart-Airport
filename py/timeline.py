"""Chronologie des événements (É6).

Lit le journal commun (results/events.log ou $AIRPORT_LOG), garde les étapes
du protocole (PROTOCOL.md §6), les regroupe par événement (ev_id) et affiche,
pour chaque événement, la chronologie depuis t0 et le délai événement -> décision.

    python3 py/timeline.py                      # journal par défaut
    python3 py/timeline.py results/demo_ai.log  # un journal précis
    python3 py/timeline.py --all                # garde aussi les lignes des tâches (T1, T5...)
"""
import os
import sys
from collections import defaultdict

STAGES = ["inject", "recv", "predict_req", "predict", "decision_req", "decision"]
EXTRA = {"T3_appel_IA", "ALERTE"}          # utiles pour la chronologie, liées à un ev_id


def read_log(path, keep_all=False):
    events = defaultdict(list)
    with open(path, encoding="utf-8", errors="replace") as f:
        for line in f:
            parts = line.rstrip("\n").split("|", 4)
            if len(parts) < 4:
                continue
            ts, node, ev, stage = parts[:4]
            det = parts[4] if len(parts) > 4 else ""
            if not keep_all and stage not in STAGES and stage not in EXTRA:
                continue
            try:
                events[int(ev)].append((int(ts), node, stage, det))
            except ValueError:
                continue
    # un vrai événement a été injecté ou reçu : écarte les numéros de jobs périodiques
    return {ev: sorted(r) for ev, r in events.items()
            if any(s in ("inject", "recv") for _, _, s, _ in r)}


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    path = args[0] if args else os.environ.get("AIRPORT_LOG", "results/events.log")
    events = read_log(path, "--all" in sys.argv)
    if not events:
        print(f"aucun événement injecté dans {path}")
        return
    summary = []
    for ev, rows in sorted(events.items(), key=lambda kv: kv[1][0][0]):
        t0 = rows[0][0]
        first = next((d for _, _, s, d in rows if s in ("inject", "recv")), "")
        print(f"\n=== événement {ev} : {first}")
        print(f"{'t (ms)':>9}  {'nœud':<4} {'étape':<13} détails")
        for ts, node, stage, det in rows:
            print(f"{(ts - t0) / 1e6:9.1f}  {node:<4} {stage:<13} {det}")
        dec = [(ts, d) for ts, _, s, d in rows if s == "decision"]
        if dec:
            last = (dec[-1][0] - t0) / 1e6
            print(f"--> {len(dec)} décision(s), première à {(dec[0][0] - t0) / 1e6:.1f} ms, "
                  f"dernière à {last:.1f} ms après l'événement initial")
            summary.append((ev, first, len(dec), (dec[0][0] - t0) / 1e6, last))
    if summary:
        print("\n=== Résumé (délai événement -> décision)")
        print(f"{'ev_id':>12}  {'événement':<28} {'décisions':>9} {'1re (ms)':>9} {'dernière (ms)':>13}")
        for ev, first, n, a, b in summary:
            print(f"{ev:>12}  {first[:28]:<28} {n:>9} {a:>9.1f} {b:>13.1f}")


if __name__ == "__main__":
    main()
