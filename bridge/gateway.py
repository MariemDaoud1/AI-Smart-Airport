"""Passerelle du mode direct : navigateur (WebSocket) <-> nœuds du dépôt (TCP).

Un navigateur ne peut pas ouvrir de socket TCP brute : cette passerelle
- lance les nœuds B (py/predictor_service.py), C (bin/node_c) et A (bin/node_a) ;
- transmet les événements tapés dans l'interface avec bin/inject (port 5001 du nœud A) ;
- suit le journal commun (results/events_live.log) et les sorties du nœud A,
  et pousse chaque ligne utile au navigateur.

Lancer depuis la racine du dépôt, venv activé :
    pip install -r bridge/requirements.txt
    python bridge/gateway.py            # ws://127.0.0.1:8765

Messages reçus du navigateur (JSON) :
    {"cmd":"start","policy":"ai","six":false}   politique : fixed, ai ou "ai first"
    {"cmd":"inject","args":["delay","TU701","25"]}
    {"cmd":"stop"}
Messages envoyés : {"type":"log","line":"ts|noeud|ev|etape|details"}, {"type":"reset"}, {"type":"info","text":"..."}
"""
import argparse
import asyncio
import json
import os
import re
import signal
import socket
import subprocess
import sys
import time

import websockets

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
LOG = os.path.join('results', 'events_live.log')
PERIODIC = {'T1_vols', 'T2_files', 'T5_decision'}          # lignes trop fréquentes : seulement si dépassement
VIA = re.compile(r'^A: (TU\d+) via (G\d+) \((\d+) m\) risque=([\d.]+)')
POLICIES = {'fixed': ['fixed'], 'ai': ['ai'], 'ai first': ['ai', 'first']}
GATES = {'G12', 'G15', 'G18'}

clients = set()
procs = []
log_pos = 0


async def broadcast(msg):
    data = json.dumps(msg)
    for c in list(clients):
        try:
            await c.send(data)
        except websockets.ConnectionClosed:
            clients.discard(c)


def port_open(port):
    with socket.socket() as s:
        s.settimeout(0.2)
        return s.connect_ex(('127.0.0.1', port)) == 0


async def wait_port(port, timeout=15):
    t = time.time()
    while time.time() - t < timeout:
        if port_open(port):
            return True
        await asyncio.sleep(0.2)
    return False


async def stop_nodes():
    for p in reversed(procs):
        if p.returncode is None:
            p.send_signal(signal.SIGINT)
    for p in procs:
        try:
            await asyncio.wait_for(p.wait(), 3)
        except asyncio.TimeoutError:
            p.kill()
    procs.clear()


async def pump_stdout(proc, node):
    """Sorties du nœud A : les lignes « via » donnent le risque de chaque porte (étape risk)."""
    async for raw in proc.stdout:
        line = raw.decode('utf-8', 'replace').rstrip()
        m = VIA.match(line) if node == 'A' else None
        if m:
            await broadcast({'type': 'log', 'line': f'{time.monotonic_ns()}|B|0|risk|{m[1]} {m[2]} dist={m[3]} risk={m[4]}'})
        elif line.startswith(('A: ATTENTION', 'Nœud', 'GATE_DOWN', '!!!')):
            await broadcast({'type': 'info', 'text': line})


async def start_nodes(policy, six):
    global log_pos
    await stop_nodes()
    if not os.path.exists('bin/node_a'):
        subprocess.run(['make', '-s'], check=False)
    os.makedirs('results', exist_ok=True)
    open(LOG, 'w').close()
    log_pos = 0
    env = dict(os.environ, AIRPORT_LOG=LOG, PYTHONUNBUFFERED='1')
    await broadcast({'type': 'reset'})
    b = await asyncio.create_subprocess_exec(sys.executable, 'py/predictor_service.py', env=env,
                                             stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
    c = await asyncio.create_subprocess_exec('./bin/node_c', *POLICIES.get(policy, ['ai']), env=env,
                                             stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
    procs.extend([b, c])
    if not (await wait_port(5002) and await wait_port(5003)):
        await broadcast({'type': 'info', 'text': 'B ou C ne démarre pas : vérifiez le venv (scikit-learn 1.8.0) et make.'})
        return
    a = await asyncio.create_subprocess_exec('./bin/node_a', *(['6vols'] if six else []), env=env,
                                             stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
    procs.append(a)
    for p, n in ((b, 'B'), (c, 'C'), (a, 'A')):
        asyncio.create_task(pump_stdout(p, n))
    await wait_port(5001)
    await broadcast({'type': 'info', 'text': f'Nœuds démarrés : C en {policy}, {6 if six else 3} vols.'})


def valid_inject(args):
    """Liste blanche des commandes de bin/inject (aucun shell n'est utilisé)."""
    if len(args) == 3 and args[0] == 'delay' and re.fullmatch(r'TU\d{3}', args[1]) and args[2].isdigit():
        return True
    if len(args) == 3 and args[0] == 'gate' and args[1] in GATES and args[2] in ('down', 'up'):
        return True
    return len(args) == 2 and args[0] == 'queue' and args[1].isdigit()


async def tail_log():
    global log_pos
    while True:
        try:
            with open(LOG, encoding='utf-8', errors='replace') as f:
                f.seek(log_pos)
                chunk = f.read()
                log_pos = f.tell()
            for line in chunk.splitlines():
                p = line.split('|')
                if len(p) >= 5 and p[3] in PERIODIC and 'depass' not in line:
                    continue
                await broadcast({'type': 'log', 'line': line})
        except FileNotFoundError:
            pass
        await asyncio.sleep(0.05)


async def handler(ws):
    clients.add(ws)
    await ws.send(json.dumps({'type': 'info', 'text': f'Passerelle prête, dépôt : {ROOT}'}))
    try:
        async for raw in ws:
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                continue
            cmd = msg.get('cmd')
            if cmd == 'start':
                await start_nodes(str(msg.get('policy', 'ai')), bool(msg.get('six')))
            elif cmd == 'stop':
                await stop_nodes()
                await ws.send(json.dumps({'type': 'info', 'text': 'Nœuds arrêtés.'}))
            elif cmd == 'inject':
                args = [str(a) for a in msg.get('args', [])]
                if not valid_inject(args):
                    await ws.send(json.dumps({'type': 'info', 'text': f'Commande refusée : {" ".join(args)}'}))
                    continue
                env = dict(os.environ, AIRPORT_LOG=LOG)
                p = await asyncio.create_subprocess_exec('./bin/inject', *args, env=env,
                                                         stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
                out, _ = await p.communicate()
                if p.returncode:
                    await ws.send(json.dumps({'type': 'info', 'text': out.decode('utf-8', 'replace').strip()}))
    finally:
        clients.discard(ws)


async def main(host, port):
    os.chdir(ROOT)
    asyncio.create_task(tail_log())
    async with websockets.serve(handler, host, port):
        print(f'Passerelle sur ws://{host}:{port} (dépôt {ROOT}). Ctrl-C pour arrêter.', flush=True)
        try:
            await asyncio.Future()
        finally:
            await stop_nodes()


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('--host', default='127.0.0.1')
    ap.add_argument('--port', type=int, default=8765)
    a = ap.parse_args()
    try:
        asyncio.run(main(a.host, a.port))
    except KeyboardInterrupt:
        pass
