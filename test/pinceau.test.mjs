import test from "node:test";
import assert from "node:assert/strict";
import { attendre, avecCarte, ouvrirPays } from "./outils.mjs";

const centre = (page) => page.evaluate(() => [focus.end.cx, focus.end.cy]);
const trait = async (page, [x, y]) => {
  await page.mouse.move(x - 40, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y, { steps: 5 });
  await page.mouse.up();
};
const hexagones = (page) => page.evaluate(() => paintStore.get(focus.key)?.size ?? 0);

test("peindre, annuler avec Ctrl+Z, puis gommer", () => avecCarte({}, async (page) => {
  await ouvrirPays(page, "France");
  const point = await centre(page);
  await page.locator('[data-tool="paint"]').click();
  await page.locator('[data-size="10"]').click();
  await trait(page, point);
  await attendre(page, () => focus.pct > 0);
  const peints = await hexagones(page);
  assert.ok(peints > 0);

  await page.keyboard.press("Control+z");
  assert.equal(await hexagones(page), 0);

  await page.locator(".region-brush button").nth(1).click();
  await trait(page, point);
  assert.equal(await hexagones(page), peints);
  await page.locator('[data-tool="erase"]').click();
  await page.locator('[data-size="45"]').click();
  await trait(page, point);
  assert.equal(await hexagones(page), 0);
}));

test("Espace déplace le pays sans peindre", () => avecCarte({}, async (page) => {
  await ouvrirPays(page, "France");
  const [x, y] = await centre(page);
  await page.mouse.move(x, y);
  await page.mouse.wheel(0, -500);
  await attendre(page, () => focusT.k > 1.5 && !fWheelRaf);
  const avant = await page.evaluate(() => focusT.x);
  await page.locator('[data-tool="paint"]').click();
  await page.keyboard.down("Space");
  await trait(page, [x, y]);
  await page.keyboard.up("Space");
  assert.equal(await hexagones(page), 0);
  assert.notEqual(await page.evaluate(() => focusT.x), avant);
  await page.keyboard.press("Escape");
  await attendre(page, () => focus.key === null);
}));

test("un pays dont les zones manquent affiche un message", () => avecCarte({ bloquer: /regions\/JPN\.js/ }, async (page) => {
  await page.locator("#search").fill("Japon");
  await page.locator(".sr-row").first().waitFor();
  await page.locator("#search").press("Enter");
  await page.getByText("Impossible de charger les zones").waitFor();
}));
