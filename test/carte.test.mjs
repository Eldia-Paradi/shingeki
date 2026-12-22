import test from "node:test";
import assert from "node:assert/strict";
import { attendre, avecCarte } from "./outils.mjs";

test("une carte vide s'affiche avec son astuce", () => avecCarte({}, async (page) => {
  assert.match(await page.locator("#stats").textContent(), /^0 pays/);
  assert.equal(await page.locator("#map-hint.hidden").count(), 0);
  assert.equal(await page.locator("#loading").count(), 0);
}));

test("survoler puis cliquer un pays l'ouvre, Échap le ferme", () => avecCarte({}, async (page) => {
  const [x, y] = await page.evaluate(() => {
    const r = canvas.getBoundingClientRect();
    const [px, py] = projection([2.5, 46.8]);
    return [r.x + transform.applyX(px), r.y + transform.applyY(py)];
  });
  await page.mouse.move(x - 2, y);
  await page.mouse.move(x, y);
  await page.locator("#tooltip.visible").waitFor();
  assert.match(await page.locator("#tooltip").innerText(), /France/);
  await page.mouse.click(x, y);
  await attendre(page, () => focus.regions.length > 0 && !focus.busy);
  assert.equal(await page.locator(".focus-name").innerText(), "France");
  await page.keyboard.press("Escape");
  await attendre(page, () => focus.key === null);
  assert.ok(await page.locator("#focus").isHidden());
}));

test("zoomer, glisser, recentrer et redimensionner", () => avecCarte({}, async (page) => {
  await page.locator("#zoom-in").click();
  await attendre(page, () => transform.k > 1.7);
  await page.mouse.move(500, 325);
  await page.mouse.wheel(0, -300);
  await attendre(page, () => transform.k > 2.5);
  await page.mouse.down();
  await page.mouse.move(380, 310, { steps: 6 });
  await page.mouse.up();
  await page.locator("#zoom-out").click();
  await page.locator("#zoom-reset").click();
  await attendre(page, () => transform.k === 1);
  await page.setViewportSize({ width: 700, height: 600 });
  await attendre(page, () => width === 700);
}));

test("la recherche ignore les accents et signale l'absence de résultat", () => avecCarte({}, async (page) => {
  await page.keyboard.press("/");
  await page.keyboard.type("bresil");
  await page.getByText("Brésil").first().waitFor();
  await page.locator("#search").fill("zzzzzz");
  await page.getByText("Aucun résultat").waitFor();
  await page.keyboard.press("Escape");
  assert.ok(await page.locator("#search-results").isHidden());
}));

test("le thème choisi est gardé, sinon celui du système", () => avecCarte({ theme: "dark" }, async (page) => {
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  assert.equal(await theme(), "dark");
  await page.locator("#menu-btn").click();
  await page.locator("#theme-toggle").click();
  await page.reload();
  assert.equal(await theme(), "light");
}));
