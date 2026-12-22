// Outils communs aux tests : ouvre la vraie carte dans Chrome, sans serveur, et mesure la couverture.
import { after, before } from "node:test";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import MCR from "monocart-coverage-reports";
import options from "./couverture.config.mjs";

const RACINE = new URL("../", import.meta.url);
const ADRESSE = "http://carte.test/";
let navigateur;

before(async () => { navigateur = await chromium.launch({ channel: "chrome" }); });
after(() => navigateur?.close());

// Chaque test a son propre profil vide : les données du vrai navigateur ne sont jamais touchées.
// `donnees` = contenu de départ du localStorage ; `bloquer` = fichiers à rendre introuvables.
export async function avecCarte({ donnees = {}, bloquer, theme = "light" }, essai) {
  const contexte = await navigateur.newContext({ viewport: { width: 1000, height: 650 }, colorScheme: theme });
  try {
    await contexte.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/vide") return route.fulfill({ contentType: "text/html", body: "" });
      const fichier = fileURLToPath(new URL("." + (url.pathname === "/" ? "/index.html" : url.pathname), RACINE));
      if (url.origin + "/" !== ADRESSE || bloquer?.test(url.pathname) || !existsSync(fichier)) return route.fulfill({ status: 404 });
      return route.fulfill({ path: fichier });
    });
    contexte.setDefaultTimeout(10_000);
    const page = await contexte.newPage();
    const erreurs = [];
    page.on("pageerror", (e) => erreurs.push(e.message));
    await page.coverage.startJSCoverage({ resetOnNavigation: false });
    await page.goto(ADRESSE + "vide"); // même adresse que la carte, pour préparer son localStorage
    await page.evaluate((d) => { for (const [k, v] of Object.entries(d)) localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v)); }, donnees);
    await page.goto(ADRESSE);
    await page.locator("#map.ready").waitFor();
    await essai(page);
    if (erreurs.length) throw new Error("Erreurs dans la page : " + erreurs.join(" | "));
    const mesures = await page.coverage.stopJSCoverage();
    await MCR(options).add(mesures.filter((m) => m.url.startsWith(ADRESSE)));
  } finally {
    await contexte.close();
  }
}

export const lire = (page, cle) => page.evaluate((c) => JSON.parse(localStorage.getItem(c)), cle);

// Attend qu'une condition évaluée dans la page devienne vraie
export const attendre = (page, condition, valeur) => page.waitForFunction(condition, valeur, { timeout: 10_000 });

export async function chercher(page, texte) {
  await page.locator("#search").fill(texte);
  await page.locator(".sr-row").first().waitFor();
}

export async function ouvrirPays(page, nom) {
  await chercher(page, nom);
  await page.locator("#search").press("Enter");
  await attendre(page, () => !focus.busy && focus.regions.length > 0);
}
