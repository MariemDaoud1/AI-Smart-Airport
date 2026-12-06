# Protocole de communication : AI Smart Airport

Responsable : É3. **Ce protocole est figé.** On ne change ni un nom de type ni un nom de champ
sans prévenir toute l'équipe. On a le droit d'**ajouter** un champ facultatif dans un `payload`.

## 1. Format d'un message

Un message = **un objet JSON sur une seule ligne**, terminé par `\n`.
Côté C : construit avec `msg_new()` / `msg_send()` et lu avec `mstr()`, `mll()`, `pnum()`, `pstr()`
(dans `common/util.h`). Côté Python : module `json`, avec `separators=(",", ":")`.

```json
{"id":1,"type":"PREDICT_REQ","origin":"A","ts_ns":123456789,"payload":{...}}
```

| Champ | Type | Sens |
|---|---|---|
| `id` | entier | Numéro du message. Pour un événement injecté, c'est le **numéro d'événement** (`ev_id`). |
| `type` | texte | Un des types du tableau 3. |
| `origin` | texte | Qui envoie : `"INJ"`, `"A"`, `"B"` ou `"C"`. |
| `ts_ns` | entier | Horodatage `CLOCK_MONOTONIC` en nanosecondes (même horloge pour tous les processus d'une machine). |
| `payload` | objet | Contenu propre au type. |

Un message JSON invalide ou d'un type inconnu est **ignoré** (pas de plantage).

## 2. Nœuds et ports (TCP, 127.0.0.1)

| Nœud | Rôle | Langage | Port d'écoute |
|---|---|---|---|
| A (Flight) | Reçoit les événements, interroge B, envoie les décisions à C | C | **5001** (événements) |
| B (IA) | Calcule le risque | Python | **5002** |
| C (Decision) | File de décisions, ordonnanceur, portes | C | **5003** |
| INJ (`bin/inject`) | Outil du professeur : déclenche un événement | C | aucun (client) |

TCP plutôt qu'UDP : une décision de porte ne doit être ni perdue ni réordonnée.

## 3. Types de messages

### 3.1 Événements injectés (INJ → A, port 5001)

| Type | Commande | Payload |
|---|---|---|
| `DELAY_EVENT` | `./bin/inject delay TU701 25` | `{"flight":"TU701","delay_min":25}` |
| `GATE_EVENT` | `./bin/inject gate G12 down` | `{"gate":"G12","state":"down"}` (`state` = `"down"` ou `"up"`) |
| `QUEUE_EVENT` | `./bin/inject queue 150` | `{"queue_len":150}` |

- `delay_min` : nouveau retard **total** du vol (il remplace l'ancien, il ne s'ajoute pas).
- `queue_len` : nombre de personnes dans la file de sécurité.
- Le nœud A convertit la file en attente (hypothèse, voir section 5) :
  `security_wait_min = queue_len / 6.75`.

### 3.2 Messages entre nœuds

| Type | Sens | Payload |
|---|---|---|
| `PREDICT_REQ` | A → B | `flight`, `delay_min`, `n_connecting`, `time_left_min`, `gate_distance_m`, `security_wait_min` ; facultatifs : `elapsed_min` (120), `hour_out` (12), `dow` (2), `ev_id` |
| `RISK_RESULT` | B → A | `flight`, `risk` (0 à 1), `infer_ms` |
| `GATE_DOWN` | A → C | `gate` ; facultatif : `ev_id` |
| `GATE_UP` | A → C | `gate` ; facultatif : `ev_id` (porte remise en service) |
| `DECISION_REQ` | A → C | `flight`, `risk` (meilleur risque), `r_G12`, `r_G15`, `r_G18` (9 = porte exclue) ; facultatif : `ev_id` |

Exemple `DECISION_REQ` :

```json
{"id":7,"type":"DECISION_REQ","origin":"A","ts_ns":123,"payload":{"flight":"TU701","risk":0.26,"r_G12":9,"r_G15":0.34,"r_G18":0.26,"ev_id":4512}}
```

## 4. Suivre un événement de bout en bout

Règle pour tous les nœuds :

1. Quand A reçoit un événement, il garde son `id` (= `ev_id`) et son `ts_ns` (= **t0**).
2. Chaque message provoqué par cet événement porte `"ev_id"` dans son `payload`.
3. Les messages `DECISION_REQ` provoqués par l'événement ont `ts_ns = t0` : le nœud C
   mesure ainsi le temps de réponse **depuis l'événement initial**.
4. Chaque nœud écrit ses étapes dans le journal commun avec `log_event()` (section 6).

## 5. Hypothèses (à reprendre dans le rapport)

| Hypothèse | Valeur | Justification |
|---|---|---|
| Débit du contrôle de sécurité | 6,75 personnes/min | 135 personnes ≈ 20 min (scénario du cadrage) ; 150 personnes ≈ 22,2 min |
| Portes candidates | G12, G15, G18 | Scénario du cadrage |
| Porte de la correspondance TU812 | B7 | Scénario du cadrage |

## 6. Journal horodaté commun

Fichier `results/events.log` (ou celui donné par la variable `AIRPORT_LOG`).
Une ligne par étape, ajoutée à la fin du fichier par tous les processus :

```
ts_ns|noeud|ev_id|etape|details
```

| Étape (`etape`) | Qui l'écrit | Quand |
|---|---|---|
| `inject` | INJ | l'événement vient d'être envoyé |
| `recv` | A | A a reçu l'événement |
| `predict_req` | A | A envoie une demande à B |
| `predict` | B | B a calculé un risque |
| `decision_req` | A | A envoie une demande de décision à C |
| `decision` | C | C a pris la décision (porte attribuée) |

Côté C : `log_event("A", ev_id, "recv", "DELAY_EVENT %s %d", vol, retard);`
Côté Python : `from eventlog import log_event` puis `log_event("B", ev_id, "predict", "risk=0.26")`.
`py/timeline.py` (É6) trie ces lignes par `ts_ns` et les regroupe par `ev_id`.