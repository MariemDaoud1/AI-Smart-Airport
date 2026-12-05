import json
import socketserver
import sys
import time
import joblib

from world import RiskModel  

HOST = "127.0.0.1"
PORT = 5002
MODEL_PATH = "py/model.joblib"

model = joblib.load(MODEL_PATH)
model.risk([0, 60, 120, 12, 2], 300, 10, 20)  

class Handler(socketserver.StreamRequestHandler):
    """Traite une connexion TCP persistante ligne par ligne (JSON)."""

    def handle(self):
        for raw in self.rfile:
            line = raw.strip()
            if not line:
                continue

            try:
                msg = json.loads(line)
            except (json.JSONDecodeError, UnicodeDecodeError):
                print("Message JSON invalide ignoré", file=sys.stderr)
                continue

            if not isinstance(msg, dict) or msg.get("type") != "PREDICT_REQ":
                continue

            try:
                p = msg["payload"]
                real = [
                    p["delay_min"],
                    p["time_left_min"],
                    p.get("elapsed_min", 120),
                    p.get("hour_out", 12),
                    p.get("dow", 2),
                ]
                dist = p["gate_distance_m"]
                sec = p["security_wait_min"]
                n_conn = p["n_connecting"]
                flight = p["flight"]
                req_id = msg["id"]
            except (KeyError, TypeError):
                print("Payload PREDICT_REQ incomplet ignoré", file=sys.stderr)
                continue

            t0 = time.perf_counter()
            risk = model.risk(real, dist, sec, n_conn)
            infer_ms = (time.perf_counter() - t0) * 1000.0

            out = {
                "id": req_id,
                "type": "RISK_RESULT",
                "origin": "B",
                "ts_ns": time.monotonic_ns(),
                "payload": {
                    "flight": flight,
                    "risk": round(risk, 3),
                    "infer_ms": round(infer_ms, 2),
                },
            }
            try:
                self.wfile.write((json.dumps(out, separators=(",", ":")) + "\n").encode("utf-8"))
                self.wfile.flush()
            except OSError:
                break


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == "__main__":
    print(f"Nœud B (IA) sur {HOST}:{PORT}", flush=True)
    with Server((HOST, PORT), Handler) as srv:
        srv.serve_forever()
