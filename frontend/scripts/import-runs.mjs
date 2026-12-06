// Copie les journaux réels de ../results dans src/data/runs (exécutions enregistrées).
// À relancer après de nouvelles mesures :  npm run runs
import { copyFileSync, existsSync, readdirSync } from 'node:fs';
const src = '../results', dst = 'src/data/runs';
let n = 0;
for (const f of readdirSync(src)) {
  if (/^events_.*\.log$/.test(f) || /^comparaison\.txt$/.test(f)) { copyFileSync(`${src}/${f}`, `${dst}/${f}`); n++; }
}
console.log(existsSync(dst) ? `${n} fichier(s) copiés dans ${dst}` : 'dossier absent');
