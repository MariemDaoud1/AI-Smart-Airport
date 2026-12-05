import os
import time
import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.isotonic import IsotonicRegression
from sklearn.metrics import average_precision_score, brier_score_loss

from world import RiskModel

DATA_PATH = "data/pairs.csv"
MODEL_PATH = "py/model.joblib"
EVAL_PATH = "results/model_eval.txt"
REAL_FEATURES = ["dep_delay_in", "layover", "elapsed_in", "hour_out", "dow"]


def augment(pairs_df, dates_subset, rng, k=4):
    """Génère k seuils T aléatoires dans [5, 90] par paire ; label = 1 si gap < T."""
    subset = pairs_df[pairs_df.date.isin(dates_subset)]
    X_real = np.repeat(subset[REAL_FEATURES].to_numpy(dtype=float), k, axis=0)
    T = rng.uniform(5.0, 90.0, len(X_real))
    y = (np.repeat(subset.gap.to_numpy(dtype=float), k) < T).astype(int)
    return np.column_stack([X_real, T]), y


def ece(probs, y_true, bins=10):
    """Erreur de calibration attendue (ECE) sur un découpage en bins."""
    idx = np.minimum((probs * bins).astype(int), bins - 1)
    return float(sum(
        abs(probs[idx == b].mean() - y_true[idx == b].mean()) * (idx == b).mean()
        for b in range(bins) if (idx == b).any()
    ))


def count_violations(pred_fn, X_sample, col, sign, delta=10.0):
    """Vérifie qu'une hausse de +delta sur col ne fait pas varier la prédiction à l'opposé de sign."""
    X_up = X_sample.copy()
    X_up[:, col] += delta
    return int((sign * (pred_fn(X_up) - pred_fn(X_sample)) < -1e-9).sum())


def main():
    lines = []

    def log(msg=""):
        print(msg)
        lines.append(msg)

    rng = np.random.default_rng(0)
    pairs = pd.read_csv(DATA_PATH).dropna()

    # Découpage chronologique strict par date (60 % train, 20 % val, 20 % test)
    dates = np.sort(pairs.date.unique())
    n_dates = len(dates)
    i1, i2 = int(0.6 * n_dates), int(0.8 * n_dates)
    tr_d, va_d, te_d = dates[:i1], dates[i1:i2], dates[i2:]
    log(f"{n_dates} jours ({len(pairs)} paires) : {len(tr_d)} entraînement, {len(va_d)} validation, {len(te_d)} test")

    Xtr, ytr = augment(pairs, tr_d, rng)
    Xva, yva = augment(pairs, va_d, rng)
    Xte, yte = augment(pairs, te_d, rng)

    # Contraintes de monotonie : +retard => +risque, +layover => -risque, +seuil T => +risque
    clf = HistGradientBoostingClassifier(
        monotonic_cst=[1, -1, 0, 0, 0, 1],
        max_iter=300,
        learning_rate=0.08,
        random_state=0,
    ).fit(Xtr, ytr)

    # Calibration isotonique sur le jeu de validation
    iso = IsotonicRegression(y_min=0.0, y_max=1.0, out_of_bounds="clip").fit(
        clf.predict_proba(Xva)[:, 1], yva
    )
    final = RiskModel(clf, iso)
    pred_cal = lambda X: iso.predict(clf.predict_proba(X)[:, 1])

    raw = clf.predict_proba(Xte)[:, 1]
    cal = pred_cal(Xte)
    rule = (Xte[:, 1] - Xte[:, 0] < Xte[:, 5]).astype(float)  # layover - retard < T
    base = np.full(len(yte), ytr.mean())

    log(f"{'méthode':<20} {'Brier':>8} {'PR-AUC':>8} {'ECE':>8}")
    scores = {}
    for name, p in [
        ("taux moyen", base),
        ("règle déterministe", rule),
        ("modèle brut", raw),
        ("modèle calibré", cal),
    ]:
        brier = brier_score_loss(yte, p)
        prauc = average_precision_score(yte, p)
        err_cal = ece(p, yte, bins=10)
        scores[name] = brier
        log(f"{name:<20} {brier:8.4f} {prauc:8.3f} {err_cal:8.4f}")

    if scores["modèle calibré"] < scores["règle déterministe"]:
        log("Validation Brier : le modèle calibré bat la règle déterministe.")
    else:
        log("ATTENTION Brier : le modèle calibré NE bat PAS la règle déterministe.")

    # Contrôle de monotonie sur un échantillon du jeu de test
    sample = Xte[:2000]
    v_delay = count_violations(pred_cal, sample, col=0, sign=1)
    v_layover = count_violations(pred_cal, sample, col=1, sign=-1)
    v_thresh = count_violations(pred_cal, sample, col=5, sign=1)
    log(f"violations de monotonie : retard {v_delay}, durée de correspondance {v_layover}, seuil {v_thresh}")

    # Évaluation sur le scénario TU701 par porte candidate
    real_tu701 = [22, 55, 120, 11, 2]
    gate_risks = {}
    for gate, dist in (("G12", 620), ("G15", 760), ("G18", 480)):
        r = final.risk(real_tu701, dist, 20, 38)
        gate_risks[gate] = r
        log(f"TU701 via {gate} ({dist} m) -> risque {r:.4f} ({r:.2f})")

    order_ok = gate_risks["G18"] < gate_risks["G12"] < gate_risks["G15"]
    log(f"ordre des risques TU701 (attendu G18 < G12 < G15) : {'OK' if order_ok else 'NON RESPECTÉ'}")

    # Mesure du temps d'inférence sur 200 appels (50 tirages Monte-Carlo chacun)
    latencies_ms = []
    for _ in range(200):
        t0 = time.perf_counter()
        final.risk(real_tu701, 480, 20, 38)
        latencies_ms.append((time.perf_counter() - t0) * 1000.0)
    log(f"inférence (50 tirages de seuil) : moyenne {np.mean(latencies_ms):.2f} ms, p99 {np.percentile(latencies_ms, 99):.2f} ms")

    joblib.dump(final, MODEL_PATH)
    log(f"modèle sauvegardé dans {MODEL_PATH}")

    os.makedirs(os.path.dirname(EVAL_PATH), exist_ok=True)
    with open(EVAL_PATH, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + "\n")


if __name__ == "__main__":
    main()
