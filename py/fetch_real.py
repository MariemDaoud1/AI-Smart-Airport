
import os
import sys

import numpy as np
import pandas as pd
from huggingface_hub import HfApi, HfFileSystem


REPO = "Algo0o/flight_delay"
OUT = "data/real_flights.csv"

N = 500_000
CHUNK = 200_000
N_HUBS = 10

HUBS = None  # Définir un set d'aéroports pour imposer les hubs


COLS = ["FL_DATE", "OP_UNIQUE_CARRIER", "ORIGIN", "DEST",
    "CRS_DEP_TIME", "CRS_ARR_TIME", "CRS_ELAPSED_TIME",
    "DEP_DELAY", "ARR_DELAY", "DISTANCE",
    "CANCELLED", "DIVERTED"]

NUM = COLS[4:10]

def hhmm_ok(x):
    return (x >= 0) & (x <= 2400) & (x % 100 < 60)


def clean(df, hubs):
    # Supprimer les lignes avec des données essentielles manquantes
    df = df.dropna(subset=COLS[:10]).copy()

    # Supprimer les vols annulés ou déroutés
    df = df[(df.CANCELLED == 0) & (df.DIVERTED == 0)].copy()

    if df.empty:
        return df

    # Normaliser les données
    df["FL_DATE"] = df["FL_DATE"].astype(str).str[:10]

    # Vérifier les valeurs numériques finies
    numeric = df[NUM].to_numpy(dtype=np.float64)
    df = df[np.isfinite(numeric).all(axis=1)].copy()

    if df.empty:
        return df

    df[NUM] = df[NUM].round().astype("int32")

    # Vérifier les horaires
    valid_time = (hhmm_ok(df.CRS_DEP_TIME) & hhmm_ok(df.CRS_ARR_TIME))
    df = df[valid_time].copy()

    # Vérifier la durée, la distance et les aéroports
    valid_route = (
        (df.CRS_ELAPSED_TIME >= 15) &
        (df.CRS_ELAPSED_TIME <= 720) &
        (df.DISTANCE > 0) &
        (df.ORIGIN != df.DEST)
    )
    df = df[valid_route].copy()

    # Éliminer les retards impossibles
    valid_delay = (
        (df.DEP_DELAY >= -60) &
        (df.DEP_DELAY <= 1440) &
        (df.ARR_DELAY >= -90) &
        (df.ARR_DELAY <= 1440)
    )
    df = df[valid_delay].copy()

    # Vérifier la cohérence des retards
    delay_diff = df.ARR_DELAY - df.DEP_DELAY
    df = df[delay_diff.between(-90, 180)].copy()

    # Vérifier la cohérence entre horaires et durée
    dep = (df.CRS_DEP_TIME % 2400) // 100 * 60 + df.CRS_DEP_TIME % 100
    arr = (df.CRS_ARR_TIME % 2400) // 100 * 60 + df.CRS_ARR_TIME % 100

    shift = ((arr - dep - df.CRS_ELAPSED_TIME + 720) % 1440) - 720
    df = df[shift.abs() <= 400].copy()

    # Supprimer les doublons
    df = df.drop_duplicates(
        subset=["FL_DATE", "OP_UNIQUE_CARRIER", "ORIGIN", "DEST", "CRS_DEP_TIME"]
    )

    if df.empty:
        return df

    # Sélectionner les hubs une seule fois
    if hubs is None:
        airports = pd.concat([df.ORIGIN, df.DEST])
        hubs = set(airports.value_counts().head(N_HUBS).index)
        print("Hubs sélectionnés :", ", ".join(sorted(hubs)))

    # Conserver les vols qui touchent au moins un hub
    df = df[df.ORIGIN.isin(hubs) | df.DEST.isin(hubs)].copy()

    # Colonnes finales
    return df[COLS[:10]].reset_index(drop=True)


def chunks():
    names = HfApi().list_repo_files(REPO, repo_type="dataset")

    files = ([f for f in names if f.endswith(".parquet")] or
             [f for f in names if f.endswith(".csv")])

    if not files:
        sys.exit("Aucun fichier Parquet ou CSV trouvé dans le dataset.")

    fs = HfFileSystem()
    for file in sorted(files):
        path = f"datasets/{REPO}/{file}"

        if file.endswith(".parquet"):
            import pyarrow.parquet as pq

            with fs.open(path, "rb") as fh:
                parquet = pq.ParquetFile(fh)
                for batch in parquet.iter_batches(batch_size=CHUNK, columns=COLS):
                    yield batch.to_pandas()

        else:
            yield from pd.read_csv("hf://" + path, usecols=COLS, chunksize=CHUNK)


def run(blocks, out=OUT, n_max=N):
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)

    if os.path.exists(out):
        os.remove(out)

    hubs = set(HUBS) if HUBS is not None else None

    n = 0
    last_date = None
    threshold_index = None

    for raw in blocks:
        df = clean(raw, hubs)

        if hubs is None and not df.empty:
            # clean() ne peut pas retourner les hubs sélectionnés,
            # ils sont donc déterminés ici à partir du bloc nettoyé.
            airports = pd.concat([df.ORIGIN, df.DEST])
            hubs = set(airports.value_counts().head(N_HUBS).index)

            df = df[df.ORIGIN.isin(hubs) | df.DEST.isin(hubs)].copy()

        if df.empty:
            continue

        # Déterminer la journée à terminer lorsque le seuil est atteint
        if last_date is None and n + len(df) >= n_max:
            threshold_index = n_max - n
            last_date = df.FL_DATE.iloc[threshold_index - 1]

        stop = False

        if last_date is not None:
            dates = df.FL_DATE.to_numpy()
            positions = np.arange(len(df))

            next_day = (dates != last_date) & (positions >= (threshold_index or 0))

            if next_day.any():
                end = np.flatnonzero(next_day)[0]
                df = df.iloc[:end]
                stop = True

            threshold_index = 0

        if not df.empty:
            df.to_csv(out, mode="a", header=(n == 0), index=False)
            n += len(df)

        if stop:
            break

    if n == 0:
        if os.path.exists(out):
            os.remove(out)
        sys.exit("Aucun vol valide trouvé.")

    return n


if __name__ == "__main__":
    if os.path.exists(OUT) and "--force" not in sys.argv:
        sys.exit(f"{OUT} existe déjà. Utilisez --force pour le remplacer.")

    total = run(chunks())

    print(f"Dataset créée : {OUT}")
    print(f"Nombre de vols conservés : {total:,}")
    print(f"Taille : {os.path.getsize(OUT) / 1e6:.1f} Mo")
