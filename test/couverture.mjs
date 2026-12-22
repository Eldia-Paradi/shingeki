// `--vider` avant les tests, puis sans argument après : fusionne les mesures et vérifie le seuil.
import MCR from "monocart-coverage-reports";
import options from "./couverture.config.mjs";

const SEUIL = 80; // % de lignes
const rapport = MCR(options);
if (process.argv.includes("--vider")) rapport.cleanCache();
else {
  const lignes = (await rapport.generate())?.summary.lines.pct ?? 0;
  if (lignes < SEUIL) {
    console.error(`Couverture trop basse : ${lignes} % de lignes, minimum ${SEUIL} %.`);
    process.exitCode = 1;
  }
}
