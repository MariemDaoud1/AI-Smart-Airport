# Modélisation temps réel, RM, DM, EDF (É4)

Fichiers : `c/rt_tasks.h` (module), `c/rt_tasks.c` (démo), `c/periodic.c`, `py/sched_sim.py`.
Résultats bruts : `results/periodic.txt`, `results/rt_tasks.txt`, `results/sched_sim.txt`, Gantt dans `sim/`.
Machine : WSL2 Ubuntu, 12 coeurs logiques. Mono-coeur forcé avec `taskset -c 0`, priorités fixes avec `SCHED_FIFO` (option `rt`).

## 1. Tableau des tâches mesuré

WCET mesuré = réponse max de la tâche seule sur un coeur libre (`./bin/periodic`, `./bin/rt_tasks`, 5 s). Inférence : `results/model_eval.txt` (É2).

| Tâche | Rôle | Type | P / inter-arrivée min | C cadrage | C mesuré (max) | D | Criticité | Noeud |
|---|---|---|---|---|---|---|---|---|
| T1 | Surveillance des vols | Périodique | 100 ms | 15 ms | 15,9 ms | 100 ms | Haute | A |
| T2 | Surveillance des files | Périodique | 500 ms | 30 ms | 30,6 ms | 500 ms | Moyenne | A |
| T3 | Inférence IA | Sporadique | 200 ms (hyp.) | 80 ms | 15,0 ms (p99, 1 porte) | 200 ms | Haute | B |
| T4 | Allocation des portes | Sporadique | 100 ms (hyp.) | 40 ms | 40,1 ms | 100 ms | Haute | C |
| T5 | Moteur de décision | Périodique | 50 ms | 20 ms | 20,6 ms | 50 ms | Très haute | C |
| T6 | Communication | Sporadique | 200 ms (hyp.) | 25 ms | non mesuré (É1/É6) | 80 ms | Moyenne | A, B, C |
| T7 | Analyse historique | Apériodique | n/a | 5 ms par tranche | 5,0 ms | aucune | Basse | hors TR |

Les calculs T1, T2, T4, T5 sont simulés par `busy_ms` : le C mesuré dépasse le C visé de moins de 1 ms (surcoût du réveil et du journal). Les inter-arrivées des sporadiques sont des hypothèses (pire cas).

## 2. Les trois exécutions de `periodic` (T5, T1, T2, U = 0,61)

| Exécution | T5 rép. max | T1 rép. max | T2 rép. max | Dépassements |
|---|---|---|---|---|
| Plusieurs coeurs | 20,6 ms | 15,9 ms | 30,6 ms | 0 |
| 1 coeur, ordonnanceur normal (CFS) | 32,5 ms | 24,4 ms | 38,9 ms | 0 |
| 1 coeur, SCHED_FIFO (priorités RM) | **20,4 ms** | 35,8 ms | 70,4 ms | 0 |
| 1 coeur, SCHED_FIFO, surcharge (C5 = 45 ms, U = 1,11) | 45,2 ms | 95,3 ms | 195,1 ms | 0 sur 5 s |

Lecture :
- Plusieurs coeurs : chaque tâche a son coeur, réponse = C.
- Un coeur sans priorités : CFS partage le temps, la tâche la plus urgente (T5) est retardée jusqu'à +12 ms. Pas de garantie.
- Un coeur avec RM : T5 est protégée (réponse = son C). Les tâches moins prioritaires attendent : T1 = C5 + C1 = 35 ms, T2 = C5 + C1 + C2 = 70 ms, exactement le pire cas théorique (instant critique).
- Surcharge : RM sacrifie les tâches les moins prioritaires (T2 passe de 70 à 195 ms et continue de dériver), T5 reste dans sa deadline.

## 3. Module `rt_tasks` : deadlines, T7 et alerte critique

| Exécution (démo T5, T1, T4, T7) | Dépassements T5/T1/T4 | T7 (jobs) | Alertes |
|---|---|---|---|
| Plusieurs coeurs | 0 / 0 / 0 | 620 | 1 (panne G12 simulée) |
| 1 coeur, CFS | 0 / 0 / 0, mais T5 jusqu'à 30,8 ms | 333 | 1 |
| 1 coeur, SCHED_FIFO (T7 en SCHED_IDLE) | 0 / 0 / 0, T5 max **20,1 ms** | 262 | 1 |
| 1 coeur, SCHED_FIFO, C x3 (U = 2,85) | 48 / 15 / 3 | 50 | 49 |

- Chaque job affiche sa deadline et « respectée » ou « dépassée », et écrit une ligne dans le journal commun (`log_event`).
- **T7 en arrière-plan** : avec SCHED_FIFO, T7 tourne seulement quand le CPU est libre et ne fait dépasser aucune tâche (T5 garde 20,1 ms). Sans priorités, T7 prend du temps CPU à T5 (jusqu'à 30,8 ms).
- **Alerte critique** : tâche de priorité maximale (98) avec deadline 50 ms. Elle part sur un événement (panne de porte) ou dès qu'une tâche critique (T5) dépasse. En surcharge, les 49 alertes ont toutes été traitées en moins de 50 ms.
- T1 = 75 ms au pire avec SCHED_FIFO : T5 (20) + T4 (40) + T1 (15), car T4 est plus prioritaire que T1.

**Point important mesuré** : quand le journal est écrit sur le disque Windows (`/mnt/c` sous WSL), une écriture peut bloquer plusieurs dizaines de ms et T5 dépasse sa deadline 8 fois sur 60, même en SCHED_FIFO. Avec `AIRPORT_LOG=/tmp/events.log`, 0 dépassement. Les entrées/sorties sont une source de gigue : pour la démo, le journal doit être sur le disque Linux.

## 4. Charge par noeud (pire cas, U = somme de C/P)

Avec les C mesurés (T3 : 2 portes x 15 ms = 30 ms ; T6 : 25 ms du cadrage).

| Noeud | Tâches | U (mesuré) | U (cadrage) | Borne RM (n tâches) | Lecture |
|---|---|---|---|---|---|
| A | T1, T2, T6 | 0,16 + 0,06 + 0,125 = **0,35** | 0,335 | 0,780 | Large marge |
| B | T3, T6 | 0,15 + 0,125 = **0,28** | 0,525 | 0,828 | Large marge (inférence plus rapide que prévu) |
| C | T5, T4, T6 | 0,41 + 0,40 + 0,125 = **0,94** | 0,925 | 0,780 | Faisable en EDF (U ≤ 1, D = P), non garanti en RM par la borne. Premier noeud à saturer si les événements doublent |

Sur un seul processeur, T1 à T6 donnent U ≈ 1,4 (cadrage) : impossible. C'est l'argument chiffré pour répartir sur trois noeuds.

## 5. Budget événement → décision

**Choix : budget de 400 ms avec des deadlines locales plus strictes.** Raison : les mesures montrent que chaque étape tient largement dans son budget, il n'y a donc pas besoin de l'objectif plus lâche de 600 ms.

| Étape | Budget | Mesuré | Marge |
|---|---|---|---|
| Détection (T1) | 50 ms | 15,9 ms | 34 ms |
| Communication A → B (T6) | 20 ms | p99 4,6 ms (aller-retour, 1 client) | 15 ms |
| Inférence (T3, 2 portes) | 150 ms | 2 x 15 ms (p99) = 30 ms | 120 ms |
| Communication B → A puis A → C (T6) | 40 ms | inclus ci-dessus pour B → A ; A → C non mesuré | |
| Décision + allocation (T5 + T4) | 100 ms | 20,6 + 40,1 = 60,7 ms | 39 ms |
| Marge | 40 ms | | |
| **Total** | **400 ms** | **≈ 112 ms (p99, hors A → C)** | |

Communication mesurée par `sched_sim.py` : 200 requêtes `PREDICT_REQ` réelles vers le noeud B (TCP, localhost, 1 client). Aller-retour A → B → A : moyenne 3,6 ms, p99 7,9 ms ; dont communication (aller-retour moins `infer_ms`) : moyenne 0,3 ms, p99 4,6 ms. Le comportement sous 10 et 50 clients est mesuré par É1 (`bench_latency.py`). Le délai réel de bout en bout sera mesuré par É6 quand les noeuds A et C (É5) existeront.

## 6. Simulation RM, DM, EDF (`py/sched_sim.py`)

Simulateur préemptif au pas de 1 ms sur une hyperpériode. Croix rouge sur les Gantt = job en retard.

**Jeux du guide (9 Gantt : `sim/{base,rm_vs_edf,rm_vs_dm}_{RM,DM,EDF}.png`)**

| Jeu | U | RM | DM | EDF |
|---|---|---|---|---|
| base T1(5,20) T2(10,50) T3(20,100) | 0,65 | 0 | 0 | 0 |
| rm_vs_edf T1(2,5) T2(4,7) | 0,97 | 1 (T2) | 1 (T2) | **0** |
| rm_vs_dm T1(2,10,D=10) T2(4,20,D=5) | 0,40 | 1 (T2) | **0** | 0 |

- `base` : U = 0,65 < borne RM 0,780, donc ordonnançable avec les trois.
- `rm_vs_edf` : U = 0,97 > 0,828, RM rate T2 (réponse 8 > 7), EDF tient car U ≤ 1.
- `rm_vs_dm` : seule D < P distingue DM de RM ; DM donne la priorité à T2 (D = 5).

**Nos tâches T1 à T5** (C du cadrage, sporadiques à leur inter-arrivée min)

| Jeu | U | RM | DM | EDF |
|---|---|---|---|---|
| noeud A (T1, T2) | 0,21 | 0 | 0 | 0 |
| noeud C (T5, T4) | 0,80 | 0 | 0 | 0 |
| un seul CPU (T1 à T5) | 1,41 | 7 (T2, T3) | 7 (T2, T3) | 41 (toutes) |

Sous surcharge : RM sacrifie seulement les tâches les moins prioritaires (T2, T3) ; EDF provoque un effet domino et toutes les tâches ratent, y compris T5. Pour un système critique en surcharge, RM/DM est plus prévisible.

**Étude de charge sur `base`** (C multiplié) : x1,5 → 0 partout ; x2 → RM 1, DM 1, EDF 2 ; x3 → RM 3, DM 3, EDF 6.

## 7. EDF guidée par l'IA (avec É2)

Politique `EDF_IA` : la deadline d'un job est avancée de `BETA x risque` (BETA = 50 ms). Un job qui traite une correspondance à risque passe donc avant.

**Risque réel par vol.** Chaque job de T3, T4, T5 traite un vol (job k → vol k mod 10). Les 10 vols sont le scénario TU701 du cadrage et 9 vols retardés (≥ 15 min) tirés des paires réelles d'É1 (`data/pairs.csv`). Leur risque est demandé au **noeud B d'É2** par de vrais messages `PREDICT_REQ` (protocole d'É3). Si le noeud B ne tourne pas, le modèle `py/model.joblib` est chargé directement. T1 et T2 surveillent tout l'aéroport : risque fixe (0,5 et 0,2).

| Vol | TU701 | TU710 | TU711 | TU712 | TU713 | TU714 | TU715 | TU716 | TU717 | TU718 |
|---|---|---|---|---|---|---|---|---|---|---|
| Risque (noeud B) | 0,229 | 0,501 | 0,569 | 0,016 | 0,090 | 0,011 | 0,919 | 0,619 | 0,039 | 0,789 |

Le risque de TU701 (0,229) est celui obtenu par É2 dans `results/predictor_test.txt` : le lien est cohérent.

Comparaison sur les mêmes tâches, simulation de 2 s. « Pondéré » = somme des risques des jobs ratés ; « haut risque » = jobs ratés dont le vol a un risque ≥ 0,3.

| Jeu | Charge | EDF classique | EDF guidée par l'IA |
|---|---|---|---|
| noeud C | C x1 à x1,2 | 0 dép. | 0 dép. |
| noeud C | C x1,3 (U = 1,04) | 47 dép., pondéré 18,6, **25 à haut risque** | 45 dép., pondéré 15,5, **19 à haut risque** |
| un seul CPU | C x1 (U = 1,41) | 88 dép., pondéré 35,0, 33 à haut risque | 87 dép., pondéré 34,2, 32 à haut risque |
| un seul CPU | C x1,1 | 90 dép., pondéré 35,8, 34 à haut risque | 88 dép., pondéré 34,5, 32 à haut risque |

Lecture :
- Sans surcharge, les deux politiques respectent toutes les deadlines : l'IA ne change rien quand le CPU suffit.
- Dès que le noeud C sature (événements plus lourds), l'EDF guidée rate **24 % de vols à haut risque en moins** (19 au lieu de 25) et réduit le coût pondéré de 17 %. Elle ne supprime pas la surcharge, elle choisit mieux qui sacrifier.
- En très forte surcharge (un seul CPU, U = 1,41), le gain est faible : presque tout est en retard, l'ordre ne peut plus sauver grand-chose.

## 8. Limites

- WSL2 n'est pas un noyau temps réel : gigue de l'hyperviseur possible (une fois T5 à 50,9 ms en multi-coeur).
- Les calculs sont simulés par attente active ; les vrais WCET de T4 et T5 seront ceux des noeuds C d'É5.
- T6 (communication) et le délai de bout en bout restent à mesurer quand les trois noeuds tourneront ensemble.
- `py/model.joblib` ne se charge qu'avec **scikit-learn 1.8.0** (version d'entraînement). `requirements.txt` ne fixe pas la version : à corriger par É2, sinon le noeud B plante sur une autre machine.
