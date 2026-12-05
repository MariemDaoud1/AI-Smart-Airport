"""Journal horodaté commun, version Python (même format que log_event dans util.h).

Une ligne par étape : ts_ns|noeud|ev_id|etape|details
time.monotonic_ns() lit la même horloge (CLOCK_MONOTONIC) que now_ns() en C.
"""
import os
import time


def log_event(node, ev_id, stage, details=""):
    line = f"{time.monotonic_ns()}|{node}|{ev_id}|{stage}|{details}\n"
    path = os.environ.get("AIRPORT_LOG", "results/events.log")
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o644)
    try:
        os.write(fd, line.encode("utf-8"))   # un seul write : pas de lignes mélangées
    finally:
        os.close(fd)
