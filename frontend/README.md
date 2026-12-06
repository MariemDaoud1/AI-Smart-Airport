# Salle de contrôle AI Smart Airport (frontend)

Interface du projet : plan 2D du terminal de nuit, tableau des départs à palettes, ressources partagées,
messages entre les nœuds, comparaison des politiques, chronologie fusionnée et banc d'essai RM, DM, EDF.

## Écrans

| Écran | Contenu |
|---|---|
| Salle de contrôle | Plan du terminal (G15, G12, G18, couloir, contrôle de sécurité, B7, zone des bus), tableau à palettes (retard, correspondances, risque par porte, décision), sémaphore des portes et bus, messages INJ → A → B → C, injection d'événements, politique `fixed`, `ai`, `ai first` |
| Comparer | Deux politiques côte à côte sur les mêmes événements, à partir des exécutions réelles du 6 décembre (`results/events_*.log`) ou de la simulation |
| Chronologie | Journaux fusionnés par événement, temps depuis l'événement initial, échéance OK ou DÉPASSÉE |
| Ordonnancement | Portage de `py/sched_sim.py` : tâches modifiables (C, P, D), événements simultanés, Gantt RM, DM, EDF |

## Mode simulation (par défaut, sans serveur)

```bash
cd frontend
npm install
npm run dev          # http://localhost:5173
npm test             # 18 tests (Vitest)
npm run build        # version statique dans dist/
```

La logique des nœuds A et C (ticks de T1 et T2, appel de l'IA par porte candidate, fenêtre de 20 ms,
T5 toutes les 50 ms, T4 au plus une fois par 100 ms, vieillissement, choix de porte) tourne dans le navigateur.
- Les **risques** sont les réponses réelles du nœud B relevées dans `results/A_*.log` : seuls les cas mesurés
  sont proposés. Un cas jamais mesuré est refusé avec un message, il n'est pas inventé.
- Les **durées** sont simulées (étiquette « durées simulées »).
- Le **pool de bus** (5 bus × 20 places) est une extension simulée : le nœud C réel affiche seulement « bus ».

Après de nouvelles mesures : `npm run runs` recopie `results/events_*.log` et `results/comparaison.txt`.

## Mode direct (vrais nœuds)

Un navigateur ne peut pas ouvrir de socket TCP : la passerelle `bridge/gateway.py` fait le lien.

```bash
# à la racine du dépôt, venv activé (scikit-learn 1.8.0)
make
pip install -r bridge/requirements.txt
python bridge/gateway.py          # ws://127.0.0.1:8765
# dans un autre terminal
cd frontend && npm run dev
```

Dans l'interface : **Direct**, puis **Démarrer B, C et A**. La passerelle lance les nœuds avec la politique choisie,
envoie les événements avec `bin/inject` (liste blanche, sans shell) et pousse les lignes du journal
`results/events_live.log` et les risques affichés par le nœud A. Adresse différente : `VITE_BRIDGE_URL=ws://hôte:port npm run dev`.

## Formats de journal acceptés

- celui du dépôt (`common/PROTOCOL.md` §6) : `ts_ns|noeud|ev_id|etape|details`
- le format court : `@ts_ns NŒUD message`

## Tests (valeurs attendues)

- base : aucun dépassement, réponses 5, 15 et 40 ms sous RM
- rm_vs_edf : T2 manque son échéance sous RM, aucun dépassement sous EDF
- rm_vs_dm : RM échoue, DM réussit
- nœud A et nœud C : aucun dépassement ; un seul CPU : 7, 7 et 41 dépassements (comme `results/sched_sim.txt`)
- étude de charge sur base (× 2 ; × 2,5 ; × 3), identique à `py/sched_sim.py`
- base + 5 événements simultanés (C = 8, D = 40) : T1 manque 3 échéances sous EDF, aucune sous RM
- scénario de référence : fixed TU702 → G15, TU703 → G18, TU701 → bus ; ai TU701 → G18, TU703 → G15, TU702 → bus
- démo du professeur : mêmes décisions que les exécutions réelles du 6 décembre, pour les trois politiques
- analyse d'une ligne `@ts NŒUD message` et d'une ligne du dépôt
