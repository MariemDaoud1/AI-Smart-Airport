# AI Smart Airport

Projet Systèmes Temps Réel, INSAT (Université de Carthage), 2026.
**Gestion prédictive des correspondances critiques : estimation du risque par IA, réallocation des portes et ordonnancement temps réel.**

## Sommaire

1. [Présentation](#1-présentation)
2. [Scénario de référence](#2-scénario-de-référence)
3. [Architecture](#3-architecture)
4. [Données et modèle d'IA](#4-données-et-modèle-dia)
5. [Modélisation temps réel](#5-modélisation-temps-réel)
6. [Synchronisation](#6-synchronisation)
7. [Ordonnancement RM, DM et EDF](#7-ordonnancement-rm-dm-et-edf)
8. [Ordonnancement intelligent](#8-ordonnancement-intelligent)
9. [Protocole de communication](#9-protocole-de-communication)
10. [Stack et structure du dépôt](#10-stack-et-structure-du-dépôt)
11. [Installation](#11-installation)
12. [Utilisation pas à pas](#12-utilisation-pas-à-pas)
13. [Expériences à rapporter](#13-expériences-à-rapporter)

---

## 1. Présentation

Quand un vol arrive en retard et qu'une porte tombe en panne, des passagers manquent leur correspondance. Ce projet simule un système d'aide à la décision qui réagit en temps réel à ces événements. Il combine trois briques :

| Brique | Rôle |
|---|---|
| **Temps réel et concurrence** | Threads POSIX, sémaphores et mutex, ordonnancement RM, DM, EDF, mesure des temps et des deadlines |
| **Intelligence artificielle** | Un modèle estime le risque qu'une correspondance soit manquée, pour chaque porte candidate |
| **Architecture distribuée** | Trois nœuds (vols, IA, décision) qui échangent des messages horodatés par sockets TCP |

**Principe directeur : l'IA aide à décider, l'ordonnancement garantit les délais.** Le risque estimé influence l'ordre de traitement des tâches non critiques et le choix de la porte. Il ne remplace jamais les garanties déterministes : les tâches à deadline stricte ne dépendent pas d'une probabilité.

**Ce que l'IA décide réellement :**
- l'ordre de traitement : le vol au risque le plus élevé est traité en premier, avec un terme de vieillissement contre la famine ;
- la porte attribuée : la distance de marche dépend de la porte, donc le risque aussi. Le nœud de décision attribue la porte qui minimise le risque.

---

## 2. Scénario de référence

TU701 est retardé de 22 min. 38 de ses passagers ont une correspondance vers TU812 (porte B7, départ 11h15). La porte G12 devient indisponible et la file de sécurité atteint 135 personnes (environ 20 min d'attente). Le système doit attribuer G15 ou G18 et décider quel vol traiter en premier.

Les trois vols simulés (jeu de test du nœud A) :

| Vol | Retard (min) | Correspondances | Durée prévue de correspondance (min) | Sécurité (min) | Distance G12 / G15 / G18 (m) |
|---|---|---|---|---|---|
| TU702 | 5 | 10 | 90 | 5 | 300 / 200 / 400 |
| TU703 | 15 | 20 | 45 | 10 | 500 / 700 / 350 |
| TU701 | 22 | 38 | 55 | 20 | 620 / 760 / 480 |

G12 est hors service, donc seules G15 et G18 sont candidates. Avec deux portes pour trois vols, l'un des vols part sur bus de secours : la priorité devient visible.

---

## 3. Architecture

```
bin/inject (professeur) --DELAY_EVENT / GATE_EVENT / QUEUE_EVENT--> Nœud A (port 5001)

Nœud A (Flight, C)  --PREDICT_REQ-->  Nœud B (IA, Python, port 5002)
      |                                        |
      |<-------------- RISK_RESULT ------------+
      |
      +--GATE_DOWN / DECISION_REQ-->  Nœud C (Decision, C, port 5003)
                                      file de tâches + ordonnanceur
                                      table des portes (sémaphore + mutex)
```

| Nœud | Langage | Responsabilité |
|---|---|---|
| **A** (Flight) | C | Écoute les événements injectés en direct (port 5001), T1 surveille les vols, T2 la file de sécurité, T3 interroge le modèle une fois par vol et par porte candidate, puis envoie les demandes de décision |
| **B** (IA) | Python | Charge le modèle une seule fois et répond aux demandes de prédiction |
| **C** (Decision) | C | Ordonne les demandes (`fixed` ou `ai`), réserve les portes, affiche la décision et le temps de réponse |

**Edge et Cloud.** L'inférence et la décision restent locales (Edge) car elles doivent répondre en quelques centaines de millisecondes. La préparation des données et l'entraînement se font hors ligne (Cloud simulé), sans contrainte de temps.

---

## 4. Données et modèle d'IA

### Idée : données réelles pour les retards, simulation pour le parcours

Aucun jeu public ne contient les correspondances réelles, les distances entre portes ni les attentes de sécurité. Le projet utilise donc des données réelles là où elles existent et la simulation ailleurs.

1. **Source réelle :** le jeu `Algo0o/flight_delay` (vols américains issus du BTS), lu en flux sur des lignes contiguës (journées complètes).
2. **Paires de vols :** même compagnie opérante, même aéroport, durée de correspondance prévue de 30 à 120 min, retour vers l'origine exclu.
3. **Écart réel :** départ réel du vol sortant moins arrivée réelle du vol entrant. Il contient les vrais retards des deux vols.
4. **Modèle :** il estime P(écart < T) à partir de ce qui est connu au décollage du vol entrant. Le seuil T est une variable d'entrée, avec des contraintes de monotonie (plus de retard, plus de risque ; plus de durée prévue, moins de risque ; plus de seuil, plus de risque).
5. **Seuil simulé :** T est le temps nécessaire pour changer de vol (marche selon la distance de la porte, attente de sécurité, débarquement, marge). Le risque d'une porte est la moyenne de P(écart < T) sur 50 tirages de T.
6. **Calibration :** correction isotonique sur un jeu de validation, découpage chronologique par date.

### Moment de prédiction : le décollage du vol entrant

| Connu à cet instant (entrée autorisée) | Futur (interdit en entrée) |
|---|---|
| Retard au départ du vol entrant | Retard à l'arrivée du vol entrant |
| Durée de correspondance prévue | Retard du vol sortant |
| Durée prévue du vol entrant | Heures réelles d'arrivée et de départ |
| Heure de départ prévue du vol sortant, jour de la semaine | |

Ni la compagnie ni l'aéroport ne sont des variables du modèle : le scénario est tunisien, ces codes n'existeraient pas à l'inférence.

### Évaluation

- Comparaison à une **règle déterministe** (durée prévue moins retard inférieure à T) et au taux moyen : le modèle ne se justifie que s'il les bat en score de Brier.
- Métriques : Brier, PR-AUC, erreur de calibration.
- Contrôle de monotonie (0 violation attendue) et temps d'inférence.
- Contrôle façon **Gate03** : taux d'écart inférieur à 25 min par durée prévue, à comparer aux ordres de grandeur publiés par ce site (même tendance attendue, pas les mêmes valeurs).

---

## 5. Modélisation temps réel

Le système est un ensemble de tâches concurrentes (threads POSIX). Paramètres de référence, à remplacer par vos mesures :

| Tâche | Rôle | Type | Période ou inter-arrivée min. | WCET | Deadline | Criticité | Nœud |
|---|---|---|---|---|---|---|---|
| T1 | Surveillance des vols | Périodique | 100 ms | 15 ms | 100 ms | Haute | A |
| T2 | Surveillance des files de sécurité | Périodique | 500 ms | 30 ms | 500 ms | Moyenne | A |
| T3 | Inférence IA | Sporadique | 200 ms | 80 ms | 200 ms | Haute | B |
| T4 | Allocation des portes et ressources | Sporadique | 100 ms | 40 ms | 100 ms | Haute | C |
| T5 | Moteur de décision | Périodique | 50 ms | 20 ms | 50 ms | Très haute | C |
| T6 | Communication entre nœuds | Sporadique | 200 ms | 25 ms | 80 ms | Moyenne | A, B, C |
| T7 | Analyse historique (Cloud simulé) | Apériodique | n/a | variable | aucune (best effort) | Basse | hors temps réel |

Les inter-arrivées des sporadiques sont des hypothèses.

**Charge par nœud (pire cas) :** A ≈ 0,335, B ≈ 0,525, C ≈ 0,925. Le nœud C est faisable en EDF mais saturera le premier si le nombre d'événements double. Sur un seul processeur, la charge dépasserait 1,5 : c'est l'argument chiffré en faveur de la distribution.

**Budget événement → décision :** détection 50 ms, communication A → B 20 ms, inférence 150 ms, communications retour 40 ms, décision 100 ms, marge 40 ms, soit 400 ms. Les deadlines locales doivent s'aligner sur ce budget, ou l'objectif est relevé à environ 600 ms.

`c/periodic.c` mesure les trois tâches périodiques (T5, T1, T2) : réveil absolu avec `clock_nanosleep`, temps de réponse depuis l'instant de relâchement, comptage des dépassements.

---

## 6. Synchronisation

| Ressource partagée | Protection |
|---|---|
| Table des portes (état de chaque porte) | Mutex |
| Nombre de portes libres | Sémaphore compteur |
| File des demandes de décision | Mutex et variable de condition |
| Pool de bus de transfert (extension) | Sémaphore compteur (5 bus) |

`c/race.c` provoque une course critique : deux threads réservent une porte au même instant (barrière de démarrage, fenêtre de course volontaire), 10 000 essais.

```bash
./bin/race nosync     # sans protection : doubles allocations
./bin/race sync       # sémaphore + mutex : 0 conflit
```

---

## 7. Ordonnancement RM, DM et EDF

`py/sched_sim.py` est un simulateur préemptif au pas de 1 ms, avec un diagramme de Gantt par politique dans `sim/`.

| Politique | Priorité |
|---|---|
| RM (Rate Monotonic) | Fixe : plus petite période |
| DM (Deadline Monotonic) | Fixe : plus petite deadline relative |
| EDF (Earliest Deadline First) | Dynamique : plus petite deadline absolue |

| Jeu (C, P, D en ms) | Utilisation | Ce qu'il montre |
|---|---|---|
| `base` : T1(5, 20), T2(10, 50), T3(20, 100) | 0,65 | Jeu d'analyse manuelle, ordonnançable avec les trois politiques |
| `rm_vs_edf` : T1(2, 5), T2(4, 7) | 0,97 | RM rate la deadline de T2, EDF la tient |
| `rm_vs_dm` : T1(2, 10, D=10), T2(4, 20, D=5) | 0,40 | DM diffère de RM seulement quand D < P |

Le script affiche aussi une étude de charge : les temps d'exécution du jeu `base` sont multipliés progressivement et les dépassements comptés par politique.

---

## 8. Ordonnancement intelligent

Le nœud C (`c/node_c.c`) traite les demandes selon une politique :

| Mode | Ordre de traitement |
|---|---|
| `fixed` | Ordre d'arrivée (priorité fixe, sans IA) |
| `ai` | Score = risque + attente / 500 ms : le risque le plus élevé passe en premier |

Choix de la porte : par défaut, la porte libre au risque minimal pour le vol. L'option `first` prend la première porte libre, ce qui isole l'apport du choix de porte.

- Une fenêtre de regroupement de 20 ms compare une rafale de demandes avant de choisir.
- Chaque demande coûte 30 ms (calcul du chemin passager et notification simulés).
- Le temps de réponse est mesuré depuis l'événement initial : il inclut inférence, réseau et ordonnancement.

**Principe de sécurité :** l'IA réordonne uniquement la file de travail non critique. Les tâches à deadline stricte restent sur leurs priorités fixes. Une priorité intelligente n'est pas une garantie de deadline.

---

## 9. Protocole de communication

Un message est un objet JSON sur une ligne, construit et lu avec cJSON côté C et `json` côté Python. Transport : TCP, ports B = 5002 et C = 5003.

```json
{"id":1,"type":"PREDICT_REQ","origin":"A","ts_ns":123456789,"payload":{"flight":"TU701","delay_min":22,"n_connecting":38,"time_left_min":55,"gate_distance_m":480,"security_wait_min":20}}
```

| Type | Sens | Contenu |
|---|---|---|
| `GATE_DOWN` | A → C | Porte hors service |
| `PREDICT_REQ` | A → B | Features d'un vol pour une porte candidate |
| `RISK_RESULT` | B → A | Risque estimé et temps d'inférence |
| `DECISION_REQ` | A → C | Risque du vol (`risk`) et risque par porte (`r_G12`, `r_G15`, `r_G18` ; 9 = porte exclue) |

Signification des champs de `PREDICT_REQ` : `delay_min` est le retard connu du vol entrant, `time_left_min` la durée de correspondance prévue, `gate_distance_m`, `security_wait_min` et `n_connecting` alimentent le temps nécessaire simulé. Champs facultatifs : `elapsed_min` (120 par défaut), `hour_out` (12), `dow` (2). `ts_ns` est une lecture de `CLOCK_MONOTONIC`, comparable entre processus d'une même machine.

---

## 10. Stack et structure du dépôt

| Couche | Technologie |
|---|---|
| Temps réel (nœuds A et C) | C (gnu11), `pthread`, `semaphore.h`, `clock_nanosleep`, cJSON |
| IA et service (nœud B) | Python 3.11, scikit-learn, pandas, numpy, joblib, datasets |
| Simulateur d'ordonnancement | Python, matplotlib |
| Communication | Sockets TCP, JSON |
| Build et démonstration | Makefile, tmux |
| Plateforme | Linux ou WSL2 |

```
common/        util.h (dont log_event), cJSON.c, cJSON.h, PROTOCOL.md
c/             race.c, bus.c, periodic.c, rt_tasks.c, rt_tasks.h,
               node_a.c, node_c.c, inject.c
py/            fetch_real.py, build_pairs.py, data_checks.py, world.py,
               train.py, predictor_service.py, eventlog.py, fake_node_a.py,
               passenger_sim.py, sched_sim.py, timeline.py, bench_latency.py
data/          real_flights.csv, pairs.csv (générés)
sim/           diagrammes de Gantt (générés)
rapport/       sections du rapport
results/       logs et mesures des expériences
bin/           exécutables (générés par make)
makefile
run_demo.sh    démonstration : tmux (live) ou auto (scénario rejoué, logs dans results/)
```

---

## 11. Installation

Linux ou WSL2 (Ubuntu), avec `gcc`, `make` et Python 3.11 ou 3.12.

```bash
sudo apt install git build-essential python3-pip python3-venv tmux
git clone https://github.com/MariemDaoud1/AI-Smart-Airport.git && cd AI-Smart-Airport
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
make

# bibliothèque JSON en C, copiée dans le dépôt
curl -L -o common/cJSON.c https://raw.githubusercontent.com/DaveGamble/cJSON/v1.7.18/cJSON.c
curl -L -o common/cJSON.h https://raw.githubusercontent.com/DaveGamble/cJSON/v1.7.18/cJSON.h
```

**Important :** `py/model.joblib` a été enregistré avec scikit-learn **1.8.0** (version fixée dans `requirements.txt`). Avec une autre version, le nœud B ne charge pas le modèle et le nœud A utilise un risque fixe de 0,5 pour tous les vols.

Toutes les commandes se lancent depuis la racine du dépôt, avec le venv activé (`source .venv/bin/activate`).

---

## 12. Utilisation pas à pas

**1. Compiler**

```bash
make
```

**2. Préparer les données et le modèle** (Internet requis pour la première commande)

```bash
python py/fetch_real.py       # lit des lignes contiguës du jeu Algo0o
python py/build_pairs.py      # paires de vols, contrôle façon Gate03
python py/train.py            # entraîne, calibre et évalue le modèle
```

À vérifier dans les sorties : la période et le nombre de vols par jour (journées complètes), la baisse du taux de correspondances manquées quand la durée prévue augmente, le tableau de comparaison (le modèle doit battre la règle déterministe en Brier), 0 violation de monotonie.

**3. Synchronisation, ordonnancement, threads**

```bash
./bin/race nosync && ./bin/race sync
python py/sched_sim.py
./bin/periodic
taskset -c 0 ./bin/periodic            # un seul cœur : contention
sudo taskset -c 0 ./bin/periodic rt    # un seul cœur + SCHED_FIFO
```

**4. Démonstration bout en bout en direct** (tmux, 4 panneaux : B, C, A et un terminal pour injecter)

```bash
chmod +x run_demo.sh
./run_demo.sh ai           # ou fixed
```

Dans le panneau `inject>`, le professeur déclenche les événements :

```bash
./bin/inject gate G12 down      # porte G12 hors service
./bin/inject delay TU701 25     # nouveau retard total de TU701
./bin/inject queue 150          # file de sécurité de 150 personnes
python3 py/timeline.py          # chronologie de l'événement à la décision
```

Quitter : `Ctrl-b` puis `d`, puis `tmux kill-session -t airport`.

Ou à la main, dans quatre terminaux (démarrer B et C avant A) :

```bash
python3 py/predictor_service.py    # nœud B
./bin/node_c ai                    # nœud C (fixed, ai ou ai first)
./bin/node_a                       # nœud A (option 6vols : surcharge)
./bin/inject gate G12 down         # événements
```

**5. Expériences rejouées automatiquement** (sans tmux, logs dans `results/`)

```bash
./run_demo.sh auto fixed           # scénario : gate G12 down, delay TU701 25, queue 150
./run_demo.sh auto ai
./run_demo.sh auto "ai first"      # isole l'apport du choix de porte
./run_demo.sh auto ai 6vols        # surcharge : événements doublés
python3 py/timeline.py results/events_ai.log
```

**6. Latence A → B sous charge** (nœud B lancé dans un autre terminal)

```bash
python3 py/bench_latency.py 1 10 50 | tee results/latency.txt
```

En cas d'`Address already in use`, un ancien processus tient le port : `pkill node_a; pkill node_c; pkill -f predictor_service`.

---

## 13. Expériences à rapporter

Valeurs mesurées (WSL2 Ubuntu). Les sorties brutes sont dans `results/`.

| # | Expérience | Commande | Résultat mesuré |
|---|---|---|---|
| 1 | Course critique sur les portes | `./bin/race nosync` / `sync` | Sans synchronisation : 9 997 doubles allocations sur 10 000 essais. Avec sémaphore + mutex : 0. Bus (`./bin/bus`) : 12 bus utilisés au maximum sans synchronisation pour 5 existants, 5 avec (`results/race.txt`, `results/bus.txt`) |
| 2 | Taux par durée prévue vs Gate03 | `python py/build_pairs.py` | À compléter (É1) |
| 3 | Modèle contre règle déterministe | `python py/train.py` | 42 jours, 565 401 paires. Brier : taux moyen 0,181, règle 0,148, modèle calibré **0,079**. PR-AUC 0,828, ECE 0,007. 0 violation de monotonie (`results/model_eval.txt`) |
| 4 | Temps d'inférence (moyenne, p99) | `python py/train.py` | 7,1 ms en moyenne, p99 15,0 ms (50 tirages de seuil) |
| 5 | Temps d'exécution et dépassements des threads | `./bin/periodic` (3 variantes) | Multi-cœur : T5 20,6 ms max. 1 cœur sans priorités : T5 jusqu'à 32,5 ms. 1 cœur SCHED_FIFO : T5 20,4 ms, T1 35,8 ms, T2 70,4 ms. 0 dépassement (`results/periodic.txt`, `rapport/E4_temps_reel.md`) |
| 6 | RM, DM, EDF et étude de charge | `python py/sched_sim.py` | `base` : 0 dépassement pour les 3 politiques. `rm_vs_edf` : RM 1, EDF 0. `rm_vs_dm` : RM 1, DM 0. Charge x3 : RM 3, DM 3, EDF 6 (`results/sched_sim.txt`, `sim/`) |
| 7 | Priorités fixes contre priorités IA | `./run_demo.sh auto fixed` / `ai` | Panne de G12, 3 répétitions. `fixed` : TU701 part en **bus**, 446,5 ms en moyenne. `ai` : TU701 obtient **G18**, 278,2 ms en moyenne (−38 %) (`results/comparaison.txt`) |
| 8 | Apport du choix de porte | `./run_demo.sh auto ai` / `"ai first"` | `ai` : TU701 obtient G18, risque **0,229**. `ai first` : G15, risque **0,294** |
| 9 | Latence inter-nœuds sous charge | `python3 py/bench_latency.py 1 10 50` | 1 client : 8,5 ms en moyenne, p99 20,4 ms. 10 clients : 486 / 574 ms. 50 clients : 2 359 / 3 217 ms. Réseau < 18 ms dans tous les cas : le goulot est l'inférence dans le nœud B (débit de 118 à 20 réponses/s) (`results/latency.txt`) |
| 10 | Surcharge : événements doublés | `./run_demo.sh auto fixed 6vols` / `ai 6vols` | `fixed` : TU705 (35 %) et TU701 (23 %) partent en bus. `ai` : TU705 obtient G15 (268 ms) et TU701 G18 (366 ms). Dernière décision : 496 ms avec 3 vols, 767 ms avec 6 vols : le nœud C sature (`results/surcharge_6vols.txt`) |
| 11 | Chronologie événement → décision | `python3 py/timeline.py` | Mode `ai`, 3 vols. Panne G12 : 296 à 496 ms. Retard TU701 : 229 ms. File 150 : 665 à 865 ms, dont environ 475 ms d'attente du réveil de T2 (période 500 ms) (`results/timeline_ai.txt`) |

**Limites observées :**
- l'événement « file de sécurité » dépasse le budget de 400 ms, car T2 ne lit la file que toutes les 500 ms ;
- le nœud B ne tient plus la deadline de 200 ms à partir de 10 clients simultanés ;
- le nœud C traite environ une décision toutes les 100 ms (inter-arrivée minimale de T4), donc le temps total croît avec le nombre de vols.

---