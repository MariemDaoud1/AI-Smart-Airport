# AI Smart Airport
 
Projet Systèmes Temps Réel, INSAT 2026. Gestion prédictive des correspondances critiques dans un aéroport simulé.
 
Quand un vol est en retard et qu'une porte tombe en panne, le système estime avec l'IA le risque de correspondance manquée, choisit une nouvelle porte et traite les demandes dans le bon ordre. L'IA aide à décider, l'ordonnancement garantit les délais.
 
## Scénario
 
TU701 est retardé de 22 min (38 passagers en correspondance vers TU812, porte B7), la porte G12 est hors service et la file de sécurité atteint 135 personnes. Le système doit attribuer G15 ou G18 et décider quel vol traiter en premier.
 
## Architecture
 
```
Nœud A (Flight, C) ──PREDICT_REQ──> Nœud B (IA, Python, port 5002)
        │                                   │
        │<────────── RISK_RESULT ───────────┘
        │
        └──DECISION_REQ──> Nœud C (Decision, C, port 5003)
                            ordonnanceur + table des portes
```
 
- **A** : lance le scénario et demande une prédiction par vol et par porte candidate.
- **B** : sert le modèle de risque (boosting monotone calibré, entraîné sur un simulateur Monte-Carlo, sortie entre 0 et 1).
- **C** : ordonne les demandes (`fixed` ou `ai`) et réserve les portes (sémaphore et mutex).
Communication : sockets TCP, un message JSON par ligne, construit et lu avec cJSON côté C (`id`, `type`, `origin`, `ts_ns`, `payload`).
 
## Ce que le projet démontre
 
| Sujet | Fichier | Résultat |
|---|---|---|
| Course critique sur les portes | `c/race.c` | Doubles allocations sans synchronisation, 0 avec |
| Threads périodiques et temps mesurés | `c/periodic.c` | Temps de réponse et dépassements |
| Modèle IA | `py/train.py`, `py/world.py` | Erreur, calibration, monotonie, hors distribution, temps d'inférence |
| RM, DM, EDF | `py/sched_sim.py` | Diagrammes de Gantt dans `sim/` |
| Ordonnancement guidé par l'IA | `c/node_c.c` | Priorité au vol à risque élevé, porte au risque minimal |
 
## Structure
 
```
common/                  util.h (temps, messages) et cJSON (cJSON.c, cJSON.h)
c/                       race.c, periodic.c, node_a.c, node_c.c
py/                      world.py, generate.py, train.py, predictor_service.py, sched_sim.py
data/  sim/  results/    données, diagrammes, mesures
Makefile
```
 
## Installation
 
Linux ou WSL2, avec `gcc`, `make` et Python 3.11.
 
```bash
sudo apt install build-essential python3-pip python3-venv tmux
python3 -m venv .venv && source .venv/bin/activate
pip install scikit-learn pandas numpy joblib matplotlib
 
# bibliothèque JSON en C (copiée dans le dépôt)
curl -L -o common/cJSON.c https://raw.githubusercontent.com/DaveGamble/cJSON/v1.7.18/cJSON.c
curl -L -o common/cJSON.h https://raw.githubusercontent.com/DaveGamble/cJSON/v1.7.18/cJSON.h
```
 
## Utilisation
 
Depuis la racine du dépôt :
 
```bash
make                                   # compile les programmes C
python py/generate.py && python py/train.py    # données et modèle
./bin/race nosync && ./bin/race sync   # synchronisation
python py/sched_sim.py                 # RM, DM, EDF
./bin/periodic                         # threads périodiques
```
 
Démonstration complète, dans trois terminaux (démarrer B et C avant A) :
 
```bash
python py/predictor_service.py         # nœud B
./bin/node_c fixed                     # nœud C, priorités fixes
./bin/node_a                           # scénario
```
 
Puis arrêter le nœud C (Ctrl-C) et comparer avec `./bin/node_c ai`, ou avec `./bin/node_c ai first` (première porte libre au lieu du risque minimal).
 