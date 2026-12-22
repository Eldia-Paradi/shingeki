// Index de recherche des villes (toutes les villes déjà présentes dans lib/regions/*.js).
//
// Usage : node scripts/build-search-index.mjs
// Produit lib/cities-index.js : window.CITY_INDEX = [[nom, a3, lon, lat, population], ...]
// (les plus peuplées d'abord), chargé seulement quand on utilise la recherche.

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, "$1")), "..");
const dir = path.join(root, "lib", "regions");
const sandbox = { window: {} };
vm.createContext(sandbox);
for (const file of fs.readdirSync(dir)) {
  if (!/^[A-Z0-9]{3}\.js$/.test(file)) continue;
  vm.runInContext(fs.readFileSync(path.join(dir, file), "utf8"), sandbox);
}

const list = [];
for (const [a3, cities] of Object.entries(sandbox.window.CITIES || {})) {
  for (const [lon, lat, name, pop] of cities) {
    if (/\s\d+$/.test(name)) continue; // arrondissements ("Lyon 03", "Paris 15"…) : la ville suffit
    list.push([name, a3, lon, lat, pop]);
  }
}
list.sort((a, b) => b[4] - a[4]);
const js = `window.CITY_INDEX = ${JSON.stringify(list)};\n`;
fs.writeFileSync(path.join(root, "lib", "cities-index.js"), js);
console.log(`${list.length} villes, ${(js.length / 1e6).toFixed(2)} Mo`);
