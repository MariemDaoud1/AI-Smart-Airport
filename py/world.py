import numpy as np

try:
    from passenger_sim import required_time
except ImportError:
    from py.passenger_sim import required_time


class RiskModel:
    """Estime P(écart < T) apprise sur des vols réels, moyennée sur T simulé."""

    def __init__(self, model, iso=None):
        self.model = model
        self.iso = iso

    def cdf(self, real, T):
        """real = [retard_entrant, layover, durée_vol, heure_sortant, jour] ; T = seuils (min)."""
        thresholds = np.asarray(T, dtype=float)
        X = np.column_stack([np.tile(real, (len(thresholds), 1)), thresholds])
        p = self.model.predict_proba(X)[:, 1]
        return self.iso.predict(p) if self.iso is not None else p

    def risk(self, real, dist, sec, n_conn, M=50):
        """Risque moyen de correspondance manquée sur M tirages Monte-Carlo."""
        thresholds = required_time(dist, sec, n_conn, M=M)
        return float(np.mean(self.cdf(real, thresholds)))
