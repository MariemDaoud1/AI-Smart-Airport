"""Banc de latence A -> B (écart 7) : N clients en parallèle envoient des PREDICT_REQ
au nœud B (port 5002) et mesurent l'aller-retour.

    python3 py/bench_latency.py              # 1, 10 et 50 clients, 1000 requêtes au total
    python3 py/bench_latency.py 1 10 50 --n 1000
"""
import json, socket, sys, threading, time
import numpy as np

REQ = {"flight": "TU701", "delay_min": 22, "n_connecting": 38, "time_left_min": 55,
       "gate_distance_m": 480, "security_wait_min": 20}


def client(n, out):
    s = socket.create_connection(("127.0.0.1", 5002)); f = s.makefile("rwb")
    for i in range(n):
        msg = {"id": i, "type": "PREDICT_REQ", "origin": "BENCH", "ts_ns": time.monotonic_ns(), "payload": REQ}
        t = time.perf_counter()
        f.write((json.dumps(msg, separators=(",", ":")) + "\n").encode()); f.flush()
        rep = json.loads(f.readline())
        out.append(((time.perf_counter() - t) * 1000, rep["payload"]["infer_ms"]))
    s.close()


def run(k, total):
    out = []
    th = [threading.Thread(target=client, args=(max(1, total // k), out)) for _ in range(k)]
    t = time.perf_counter()
    for x in th: x.start()
    for x in th: x.join()
    dur = time.perf_counter() - t
    rtt = np.array([a for a, _ in out]); inf = np.array([b for _, b in out])
    return len(out), rtt.mean(), np.percentile(rtt, 99), inf.mean(), (rtt - inf).mean(), len(out) / dur


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    total = int(sys.argv[sys.argv.index("--n") + 1]) if "--n" in sys.argv else 1000
    if "--n" in sys.argv: args.remove(str(total))
    print(f"{'clients':>7} {'req':>5} {'RTT moy':>9} {'RTT p99':>9} {'inférence':>10} {'réseau+file':>12} {'débit':>8}")
    for k in map(int, args or [1, 10, 50]):
        n, m, p99, inf, net, thr = run(k, total)
        print(f"{k:>7} {n:>5} {m:>7.2f}ms {p99:>7.2f}ms {inf:>8.2f}ms {net:>10.2f}ms {thr:>6.0f}/s")
