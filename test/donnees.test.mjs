// Les données enregistrées sont ce qu'il y a de plus précieux : ces tests vérifient qu'on ne les perd pas.
import test from "node:test";
import assert from "node:assert/strict";
import { attendre, avecCarte, chercher, lire, ouvrirPays } from "./outils.mjs";

const colorierLyon = async (page, bouton = "Visité") => {
  await chercher(page, "Lyon");
  await page.locator(".sr-row", { hasText: "Lyon" }).first().getByText(bouton).click();
  await attendre(page, () => countryPct["250"] > 0);
};

test("une ville coloriée est encore là après un rechargement", () => avecCarte({}, async (page) => {
  await colorierLyon(page);
  await attendre(page, () => localStorage.getItem("map-visitor:cells")?.includes("visited"));
  await page.reload();
  await attendre(page, () => countryPct["250"] > 0);
  assert.match(await page.locator("#stats").textContent(), /^1 pays/);
}));

test("« Annuler » retire la ville coloriée", () => avecCarte({}, async (page) => {
  await colorierLyon(page, "Habité");
  assert.equal(await page.evaluate(() => livedFlag.get("250")), true);
  await page.locator("#toast button").click();
  await attendre(page, () => !countryPct["250"]);
  await attendre(page, () => localStorage.getItem("map-visitor:cells") === "{}");
}));

test("l'ancien format par zones est converti sans perte", () => avecCarte(
  {},
  async (page) => {
    // Le code de zone doit exister : on prend celui d'une vraie région française
    const code = await page.evaluate(async () => {
      const topo = await loadRegions("FRA");
      return topo.objects[Object.keys(topo.objects)[0]].geometries[0].properties.adm1_code;
    });
    await page.evaluate((c) => localStorage.setItem("map-visitor:regions", JSON.stringify({ 250: { [c]: "visited" } })), code);
    await page.reload();
    await attendre(page, () => paintStore.get("250")?.size > 0);
    await attendre(page, () => localStorage.getItem("map-visitor:cells")?.includes("250"));
    assert.deepEqual(await lire(page, "map-visitor:regions"), {});
  },
));

test("« Tout effacer » demande confirmation", () => avecCarte(
  { donnees: { "map-visitor:wishlist": ["392"] } },
  async (page) => {
    await colorierLyon(page);
    const effacer = async (reponse) => {
      page.once("dialog", (d) => (reponse ? d.accept() : d.dismiss()));
      await page.locator("#menu-btn").click();
      await page.locator("#reset-data").click();
    };
    await effacer(false);
    assert.deepEqual(await lire(page, "map-visitor:wishlist"), ["392"]);
    assert.ok(await page.evaluate(() => paintStore.size) > 0);
    await effacer(true);
    await attendre(page, () => localStorage.getItem("map-visitor:cells") === "{}");
    assert.deepEqual(await lire(page, "map-visitor:wishlist"), []);
    assert.match(await page.locator("#stats").textContent(), /^0 pays/);
  },
));

test("les envies sont enregistrées", () => avecCarte({}, async (page) => {
  await chercher(page, "Japon");
  await page.locator(".sr-act[title=\"Envie d'y aller\"]").first().click();
  assert.deepEqual(await lire(page, "map-visitor:wishlist"), ["392"]);
  await ouvrirPays(page, "Japon");
  assert.equal(await page.locator(".wish-btn").innerText(), "★ Dans mes envies");
  await page.locator(".wish-btn").click();
  assert.deepEqual(await lire(page, "map-visitor:wishlist"), []);
}));
