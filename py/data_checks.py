
import numpy as np
import pandas as pd

PAIR_COLS = ['date', 'dep_delay_in', 'layover', 'elapsed_in', 'hour_out', 'dow', 'gap']
FEATURES = ['dep_delay_in', 'layover', 'elapsed_in', 'hour_out', 'dow']
FORBIDDEN = ['arr_delay_in', 'dep_delay_out', 'ARR_DELAY', 'arr_act', 'dep_act']

GATE03 = {'30-39 min': (29, 39, 0.15), '60-74 min': (59, 74, 0.08), '90-120 min': (89, 120, 0.04)}
BINS = [29, 39, 49, 59, 74, 89, 120]
THRESHOLD = 25


def check_schema(pairs):
    problems = []

    if list(pairs.columns) != PAIR_COLS:
        problems.append(f"colonnes incorrectes : {list(pairs.columns)}")

    missing = [c for c in FEATURES if c not in pairs.columns]
    if missing:
        problems.append(f"features manquantes : {missing}")

    leak = [c for c in FORBIDDEN if c in pairs.columns]
    if leak:
        problems.append(f"information future présente : {leak}")

    na = pairs.isna().sum()
    if na.any():
        problems.append(f"valeurs manquantes : {na[na > 0].to_dict()}")

    print('schéma :', 'OK' if not problems else 'PROBLÈME')
    for problem in problems:
        print('  -', problem)

    return not problems


def miss_rate_table(pairs):
    intervals = pd.cut(pairs.layover, BINS)
    grouped = (pairs.gap < THRESHOLD).groupby(intervals, observed=True)

    rate = grouped.mean()
    count = grouped.size()

    print(f"taux d'écart < {THRESHOLD} min par durée prévue :")
    for interval in rate.index:
        print(f"  {str(interval):12} {100 * rate[interval]:6.1f} %  ({count[interval]} paires)")

    return rate


def gate03_compare(pairs):
    rate = miss_rate_table(pairs)

    print('comparaison à Gate03 (même tendance attendue, pas les mêmes valeurs) :')
    print(f"  {'tranche':12} {'nous':>8} {'Gate03':>8}")

    for name, (lo, hi, ref) in GATE03.items():
        selected = pairs.loc[(pairs.layover > lo) & (pairs.layover <= hi), 'gap']
        ours = (selected < THRESHOLD).mean() if not selected.empty else np.nan
        result = f"{100 * ours:7.1f} %" if pd.notna(ours) else "    N/A"
        print(f"  {name:12} {result:>8} {100 * ref:7.1f} %")

    decreasing = len(rate) > 1 and bool(np.all(np.diff(rate.to_numpy()) <= 0.01))
    print('tendance décroissante :', 'OK' if decreasing else 'ATTENTION, à expliquer dans le rapport')

    return decreasing