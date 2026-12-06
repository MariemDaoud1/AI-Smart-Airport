"""Faux nœud A (É3), uniquement pour tester bin/inject tant que le vrai
nœud A (É5) n'existe pas. Il écoute le port 5001, affiche chaque événement
reçu et l'écrit dans le journal commun (étape "recv").

    python3 py/fake_node_a.py        (Ctrl-C pour arrêter)
"""
import json
import socketserver
import sys

sys.path.insert(0, "py")
from eventlog import log_event  # noqa: E402

SEC_RATE = 6.75  # personnes/min : hypothèse du protocole (135 pers. ≈ 20 min)


class Handler(socketserver.StreamRequestHandler):
    def handle(self):
        for raw in self.rfile:
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                print("message JSON invalide ignoré")
                continue
            t, p, ev = msg.get("type"), msg.get("payload", {}), msg.get("id")
            if t == "DELAY_EVENT":
                txt = f"retard de {p['flight']} -> {p['delay_min']} min"
            elif t == "GATE_EVENT":
                txt = f"porte {p['gate']} -> {p['state']}"
            elif t == "QUEUE_EVENT":
                txt = (f"file de sécurité -> {p['queue_len']} personnes "
                       f"(≈ {p['queue_len'] / SEC_RATE:.1f} min d'attente)")
            else:
                txt = f"type inconnu {t}, ignoré"
            print(f"[A] événement {ev} reçu : {txt}", flush=True)
            log_event("A", ev, "recv", f"{t} {txt}")


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == "__main__":
    print("Faux nœud A : écoute sur 127.0.0.1:5001", flush=True)
    Server(("127.0.0.1", 5001), Handler).serve_forever()
