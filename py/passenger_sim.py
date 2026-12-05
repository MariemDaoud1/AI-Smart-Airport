import numpy as np

SEC_RATE = 6.75   # personnes/min 


def queue_to_wait(n_people, rate=SEC_RATE):
    # attente moyenne (min) pour n_people à un débit donné
    return n_people / rate


def required_time(dist, sec, n_conn, M=50, seed=0, speed=75, margin=5):
    # Temps nécessaire (min) pour rejoindre le vol suivant
    rng = np.random.default_rng(seed)
    walk = dist / rng.lognormal(np.log(speed), 0.2, M)
    wait = rng.gamma(4.0, sec / 4.0, M)            # moyenne = sec
    deplane = rng.gamma(3.0, 1.0, M)               # moyenne 3 min
    return walk + wait + deplane + margin + 0.05 * n_conn   # 3 s par passager