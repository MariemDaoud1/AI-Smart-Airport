// Données du système, recopiées du dépôt (aucune valeur inventée).
// Vols : c/node_a.c (tableaux BASE et EXTRA). Risques : sorties réelles du nœud B
// relevées dans results/A_*.log (lignes « A: TUxxx via Gyy (d m) risque=r »).

export const GATES = ['G12', 'G15', 'G18'] as const;
export type GateName = (typeof GATES)[number];

export interface Flight {
  id: string;
  delay: number;        // retard connu du vol entrant (min)
  nconn: number;        // passagers en correspondance
  left: number;         // durée de correspondance prévue (min)
  dist: Record<GateName, number>; // m jusqu'à la porte de correspondance (TU812 : B7)
}

export const BASE_FLIGHTS: Flight[] = [
  { id: 'TU702', delay: 5, nconn: 10, left: 90, dist: { G12: 300, G15: 200, G18: 400 } },
  { id: 'TU703', delay: 15, nconn: 20, left: 45, dist: { G12: 500, G15: 700, G18: 350 } },
  { id: 'TU701', delay: 22, nconn: 38, left: 55, dist: { G12: 620, G15: 760, G18: 480 } },
];
export const EXTRA_FLIGHTS: Flight[] = [
  { id: 'TU704', delay: 10, nconn: 15, left: 60, dist: { G12: 400, G15: 350, G18: 550 } },
  { id: 'TU705', delay: 25, nconn: 30, left: 50, dist: { G12: 700, G15: 450, G18: 600 } },
  { id: 'TU706', delay: 8, nconn: 12, left: 75, dist: { G12: 350, G15: 500, G18: 300 } },
];
/** Ordre du nœud A : TU702, TU703, (TU704 à TU706), TU701 en dernier (pire cas pour l'ordre fixe). */
export function flightsFor(six: boolean): Flight[] {
  return six ? [BASE_FLIGHTS[0], BASE_FLIGHTS[1], ...EXTRA_FLIGHTS, BASE_FLIGHTS[2]] : [...BASE_FLIGHTS];
}

/** Hypothèses du protocole (common/PROTOCOL.md §5) et du nœud A. */
export const SEC_RATE = 6.75;       // personnes/min au contrôle
export const QUEUE_INIT = 135;      // file du cadrage : 135 personnes ≈ 20 min
export const SEC_DELTA = 1.0;       // variation d'attente qui déclenche une réévaluation (min)
export const secWaitFor = (people: number) => Math.round((people / SEC_RATE) * 10) / 10;

/**
 * Risques mesurés : clé « vol|retard|attente sécurité » → risque par porte.
 * Seuls les états réellement rencontrés pendant les exécutions du 6 décembre existent.
 * G12 n'a jamais été évaluée (elle tombe en panne avant toute évaluation).
 */
export const MEASURED_RISK: Record<string, Partial<Record<GateName, number>>> = {
  'TU702|5|20': { G15: 0.003, G18: 0.004 },
  'TU703|15|20': { G15: 0.278, G18: 0.202 },
  'TU701|22|20': { G15: 0.294, G18: 0.229 },
  'TU704|10|20': { G15: 0.058, G18: 0.075 },
  'TU705|25|20': { G15: 0.347, G18: 0.383 },
  'TU706|8|20': { G15: 0.015, G18: 0.012 },
  'TU701|25|20': { G15: 0.358, G18: 0.292 },
  'TU702|5|22.2': { G15: 0.004, G18: 0.004 },
  'TU703|15|22.2': { G15: 0.315, G18: 0.236 },
  'TU701|25|22.2': { G15: 0.393, G18: 0.327 },
  'TU704|10|22.2': { G15: 0.075, G18: 0.092 },
  'TU705|25|22.2': { G15: 0.386, G18: 0.426 },
  'TU706|8|22.2': { G15: 0.019, G18: 0.014 },
};
export function measuredRisk(flight: string, delay: number, sec: number, gate: GateName): number | undefined {
  return MEASURED_RISK[`${flight}|${delay}|${Math.round(sec * 10) / 10}`]?.[gate];
}

/** Paramètres temporels des nœuds (c/node_a.c, c/node_c.c, tableau des tâches). */
export const TIMING = {
  T1_P: 100, T1_C: 15,          // surveillance des vols
  T2_P: 500, T2_C: 30,          // surveillance des files
  T3_MIN: 200, T3_D: 200,       // appel de l'IA (sporadique)
  T5_P: 50, T5_C: 20,           // moteur de décision
  T4_MIN: 100, T4_C: 40, T4_D: 100, // allocation des portes
  BATCH_MS: 20, MAX_WAIT_MS: 100, AGING_MS: 500,
  ALERT_D: 50,
  INFER_MS: 7.1,                // inférence moyenne (results/model_eval.txt)
  NET_MS: 0.5,                  // aller simple local, ordre de grandeur (results/latency.txt)
  BUDGET_MS: 400,               // budget événement → décision (guide, étape 5)
};

/** Extension simulée : pool de bus (c/bus.c : 5 bus). 20 places par bus : hypothèse. */
export const BUS_POOL = 5;
export const BUS_SEATS = 20;
