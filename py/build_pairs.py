
import os
import sys
import numpy as np
import pandas as pd

from data_checks import PAIR_COLS, check_schema, gate03_compare

IN, OUT = "data/real_flights.csv", "data/pairs.csv"
LAYOVER_MIN, LAYOVER_MAX = 30, 120
KEEP, MIN_DAY_SHARE, MIN_DAYS = 0.10, 0.8, 5

rng = np.random.default_rng(0)

INPUT_COLS = [
    "FL_DATE", "OP_UNIQUE_CARRIER", "ORIGIN", "DEST",
    "CRS_DEP_TIME", "CRS_ARR_TIME", "CRS_ELAPSED_TIME",
    "DEP_DELAY", "ARR_DELAY"
]


def load_complete_days(path):
    df = pd.read_csv(path, usecols=INPUT_COLS)
    if df.empty:
        return df

    per_day = df.groupby("FL_DATE", sort=False).size()
    full = per_day[per_day >= MIN_DAY_SHARE * per_day.median()].index
    dropped = sorted(set(per_day.index) - set(full))

    print("%d vols sur %d jours ; journées écartées : %s" %
          (len(df), len(per_day), ", ".join(map(str, dropped)) or "aucune"))

    return df[df.FL_DATE.isin(full)].copy()


def hhmm_to_min(values):
    x = np.asarray(values, dtype=np.int32) % 2400
    return (x // 100) * 60 + x % 100


def add_times(df):
    dates = pd.to_datetime(df.FL_DATE)
    day = (dates - pd.Timestamp("2020-01-01")).dt.days.to_numpy()
    dep_min, arr_min = hhmm_to_min(df.CRS_DEP_TIME), hhmm_to_min(df.CRS_ARR_TIME)
    elapsed = df.CRS_ELAPSED_TIME.to_numpy(dtype=np.float64)

    shift = ((arr_min - dep_min - elapsed + 720) % 1440) - 720
    dep_sched = day * 1440 + dep_min
    arr_sched = dep_sched + elapsed + shift

    df["dep_sched"], df["arr_sched"] = dep_sched, arr_sched
    df["dep_act"] = dep_sched + df.DEP_DELAY.to_numpy(dtype=np.float64)
    df["arr_act"] = arr_sched + df.ARR_DELAY.to_numpy(dtype=np.float64)
    df["dow"] = dates.dt.dayofweek.to_numpy()

    valid = np.abs(shift) <= 400
    if not valid.all():
        print(f"{(~valid).sum()} vols écartés : décalage horaire incohérent")

    return df.loc[valid].reset_index(drop=True)


def sample_positions(total):
    if total <= 0:
        return np.empty(0, dtype=np.int64)
    if not 0 < KEEP <= 1:
        raise ValueError("KEEP doit être compris entre 0 et 1.")
    if KEEP == 1:
        return np.arange(total, dtype=np.int64)

    selected, position = [], 0

    while position < total:
        size = max(256, min(1_000_000, int((total - position) * KEEP * 1.15) + 16))
        positions = position + np.cumsum(rng.geometric(KEEP, size), dtype=np.int64) - 1
        valid = positions < total

        if valid.any():
            selected.append(positions[valid])
        if not valid.all():
            break

        position = int(positions[-1]) + 1

    return np.concatenate(selected) if selected else np.empty(0, dtype=np.int64)


def pair_group(I, O):
    if I.empty or O.empty:
        return None

    od, arrivals = O.dep_sched.to_numpy(), I.arr_sched.to_numpy()
    lo = np.searchsorted(od, arrivals + LAYOVER_MIN, side="left")
    hi = np.searchsorted(od, arrivals + LAYOVER_MAX, side="right")
    cnt = hi - lo
    total = int(cnt.sum())

    if total == 0:
        return None

    selected = sample_positions(total)
    if not selected.size:
        return None

    cumulative = np.cumsum(cnt, dtype=np.int64)
    ii = np.searchsorted(cumulative, selected, side="right")
    oo = lo[ii] + selected - (cumulative[ii] - cnt[ii])

    i, o = I.iloc[ii], O.iloc[oo]
    not_back = o.DEST.to_numpy() != i.ORIGIN.to_numpy()

    if not not_back.any():
        return None

    pairs = pd.DataFrame({
        "date": i.FL_DATE.to_numpy(),
        "dep_delay_in": i.DEP_DELAY.to_numpy(),
        "layover": o.dep_sched.to_numpy() - i.arr_sched.to_numpy(),
        "elapsed_in": i.CRS_ELAPSED_TIME.to_numpy(),
        "hour_out": (o.dep_sched.to_numpy() % 1440) // 60,
        "dow": i.dow.to_numpy(),
        "gap": o.dep_act.to_numpy() - i.arr_act.to_numpy()
    })

    return pairs.loc[not_back, PAIR_COLS]


def build(df):
    if df.empty:
        return pd.DataFrame(columns=PAIR_COLS)

    sorted_df = df.sort_values("dep_sched", kind="mergesort")
    out_g = {
        key: group for key, group in
        sorted_df.groupby(["OP_UNIQUE_CARRIER", "ORIGIN"], sort=False)
    }

    chunks = []
    for (carrier, airport), I in df.groupby(["OP_UNIQUE_CARRIER", "DEST"], sort=False):
        O = out_g.get((carrier, airport))
        if O is None:
            continue

        pairs = pair_group(I, O)
        if pairs is not None and not pairs.empty:
            chunks.append(pairs)

    return pd.concat(chunks, ignore_index=True)[PAIR_COLS] if chunks else pd.DataFrame(columns=PAIR_COLS)


if __name__ == "__main__":
    if not 0 < KEEP <= 1:
        sys.exit("Erreur : KEEP doit être compris entre 0 et 1.")

    os.makedirs(os.path.dirname(OUT) or ".", exist_ok=True)
    flights = add_times(load_complete_days(IN))
    pairs = build(flights)
    pairs.to_csv(OUT, index=False)

    if pairs.empty:
        sys.exit("Aucune paire compatible trouvée.")

    n_days = pairs.date.nunique()
    print("%d paires, %d jours, du %s au %s" %
          (len(pairs), n_days, pairs.date.min(), pairs.date.max()))

    if n_days < MIN_DAYS:
        print("ATTENTION : moins de %d jours. Augmentez N dans fetch_real.py et relancez." % MIN_DAYS)

    p50, p05, p95 = np.percentile(pairs.gap, [50, 5, 95])
    print("Écart réel (min) : médiane %.0f, 5e centile %.0f, 95e centile %.0f" % (p50, p05, p95))

    if not check_schema(pairs):
        sys.exit("Dataset invalide.")

    gate03_compare(pairs)