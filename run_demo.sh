#!/usr/bin/env bash
# run_demo.sh (É6) : démonstration AI Smart Airport.
#
#   ./run_demo.sh ai              tmux : B, C (ai), A + un panneau pour bin/inject (démo live)
#   ./run_demo.sh fixed           idem avec priorités fixes
#   ./run_demo.sh auto ai         sans tmux : scénario du professeur rejoué, logs dans results/
#   ./run_demo.sh auto fixed
#   ./run_demo.sh auto "ai first"
#   ./run_demo.sh auto ai 6vols   surcharge : 6 vols au lieu de 3
#
# Scénario automatique : gate G12 down, delay TU701 25, queue 150 (2 s entre chaque).
cd "$(dirname "$0")"
[ -f .venv/bin/activate ] && source .venv/bin/activate
PY=${PYTHON:-python3}

cleanup(){ pkill -INT -x node_a 2>/dev/null; pkill -INT -x node_c 2>/dev/null
           pkill -f predictor_service.py 2>/dev/null; sleep 1; }

wait_port(){ for _ in $(seq 1 50); do (exec 3<>/dev/tcp/127.0.0.1/$1) 2>/dev/null && return 0; sleep 0.2; done
             echo "le port $1 ne répond pas"; return 1; }

make -s || exit 1
mkdir -p results

if [ "$1" = "auto" ]; then
  POL=${2:-ai}; A_OPT=${3:-}
  TAG=$(echo "$POL $A_OPT" | tr -s ' ' '_' | sed 's/_$//')
  export AIRPORT_LOG=results/events_$TAG.log
  rm -f "$AIRPORT_LOG"; cleanup
  $PY py/predictor_service.py > results/B_$TAG.log 2>&1 &
  ./bin/node_c $POL           > results/C_$TAG.log 2>&1 &
  wait_port 5002 && wait_port 5003 || { cleanup; exit 1; }
  ./bin/node_a $A_OPT         > results/A_$TAG.log 2>&1 &
  wait_port 5001 || { cleanup; exit 1; }
  ./bin/inject gate G12 down;  sleep 2
  ./bin/inject delay TU701 25; sleep 2
  ./bin/inject queue 150;      sleep 3
  cleanup
  echo; echo "=== Décisions du nœud C ($POL $A_OPT)"
  grep -E "^DECISION |^GATE_" results/C_$TAG.log
  $PY py/timeline.py "$AIRPORT_LOG" | tee results/timeline_$TAG.txt | tail -6
  echo "Logs : results/{A,B,C}_$TAG.log, $AIRPORT_LOG, results/timeline_$TAG.txt"
  exit 0
fi

POL=${1:-ai}
cleanup
tmux kill-session -t airport 2>/dev/null
export AIRPORT_LOG=results/events.log
tmux new-session  -d -s airport -e AIRPORT_LOG="$AIRPORT_LOG" "$PY py/predictor_service.py; read"
tmux split-window -h -t airport "./bin/node_c $POL; read"
wait_port 5002; wait_port 5003
tmux split-window -v -t airport.0 "./bin/node_a; read"
tmux split-window -v -t airport.1 "bash --rcfile <(echo 'PS1=\"inject> \"; echo Commandes : ./bin/inject gate G12 down, delay TU701 25, queue 150; echo Chronologie : python3 py/timeline.py')"
tmux select-layout -t airport tiled
tmux attach -t airport
