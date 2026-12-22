// Prépare les régions (découpage administratif niveau 1) pour le mode focus.
//
// Usage : node scripts/build-regions.mjs <dossier-données>
//   <dossier-données> doit contenir (Natural Earth, https://www.naturalearthdata.com) :
//     - admin1.geojson  = ne_10m_admin_1_states_provinces.geojson
//     - admin0.geojson  = ne_50m_admin_0_countries.geojson
//     - cities5000.txt  = villes de plus de 5000 hab. (GeoNames, CC BY 4.0,
//                         https://download.geonames.org/export/dump/cities5000.zip)
//
// Produit :
//   lib/regions/<ADM0_A3>.js  -> un fichier par pays (zones + villes), chargé à l'ouverture du pays
//   lib/regions/index.js      -> clé pays de la carte -> { a3, fr (nom français), regions (dispo ?) }

import fs from "node:fs";
import path from "node:path";
import mapshaper from "mapshaper";

const dataDir = process.argv[2];
if (!dataDir) {
  console.error("Usage : node scripts/build-regions.mjs <dossier-données>");
  process.exit(1);
}
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, "$1")), "..");
const outDir = path.join(root, "lib", "regions");
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

// 1) Simplifier les régions et les découper par pays
const SIMPLIFY = "12%";
const input = { "admin1.geojson": fs.readFileSync(path.join(dataDir, "admin1.geojson"), "utf8") };
const output = await mapshaper.applyCommands(
  `-i admin1.geojson -filter-fields adm1_code,name,name_fr,adm0_a3,region ` +
  `-simplify ${SIMPLIFY} weighted keep-shapes -split adm0_a3 ` +
  `-o format=topojson singles quantization=100000 extension=.json`,
  input
);

// 2) Villes par pays : [lon, lat, nom, population, rang], les plus importantes d'abord
//    rang : 2 = capitale, 1 = chef-lieu de région, 0 = autre
const admin0 = JSON.parse(fs.readFileSync(path.join(dataDir, "admin0.geojson"), "utf8"));
const iso2ToA3 = new Map();
for (const f of admin0.features) {
  const p = f.properties;
  for (const iso of [p.ISO_A2_EH, p.ISO_A2]) if (iso && iso !== "-99" && !iso2ToA3.has(iso)) iso2ToA3.set(iso, p.ADM0_A3);
}
const cities = new Map();
let cityCount = 0;
const citiesFile = path.join(dataDir, "cities5000.txt");
if (fs.existsSync(citiesFile)) {
  for (const line of fs.readFileSync(citiesFile, "utf8").split("\n")) {
    const c = line.split("\t");
    if (c.length < 15) continue;
    const a3 = iso2ToA3.get(c[8]);
    if (!a3) continue;
    const rank = c[7] === "PPLC" ? 2 : c[7] === "PPLA" ? 1 : 0;
    if (!cities.has(a3)) cities.set(a3, []);
    cities.get(a3).push([+(+c[5]).toFixed(3), +(+c[4]).toFixed(3), c[1], +c[14] || 0, rank]);
    cityCount++;
  }
  // On ne garde que les MAX_CITIES plus grandes villes de chaque pays (capitale toujours incluse)
  const MAX_CITIES = 200;
  for (const [a3, list] of cities) {
    const kept = list.sort((a, b) => (b[4] === 2) - (a[4] === 2) || b[3] - a[3]).slice(0, MAX_CITIES);
    cities.set(a3, kept.sort((a, b) => b[4] - a[4] || b[3] - a[3]));
  }
}

const available = new Set();
let total = 0;
for (const [file, content] of Object.entries(output)) {
  const a3 = file.replace(/^admin1-?/, "").replace(/\.json$/, "");
  if (!/^[A-Z0-9]{3}$/.test(a3)) { console.warn("Fichier ignoré :", file); continue; }
  const js = `(window.REGIONS = window.REGIONS || {})[${JSON.stringify(a3)}] = ${content};\n` +
    `(window.CITIES = window.CITIES || {})[${JSON.stringify(a3)}] = ${JSON.stringify(cities.get(a3) || [])};\n`;
  fs.writeFileSync(path.join(outDir, `${a3}.js`), js);
  available.add(a3);
  total += js.length;
}

// 3) Faire le lien entre les pays de la carte (world-atlas) et les codes Natural Earth
const byName = new Map();
for (const f of admin0.features) {
  const p = f.properties;
  for (const n of [p.NAME, p.NAME_LONG, p.NAME_EN, p.ADMIN]) if (n && !byName.has(n)) byName.set(n, p);
}

const worldJs = fs.readFileSync(path.join(root, "lib", "world-50m.js"), "utf8");
const world = JSON.parse(worldJs.slice(worldJs.indexOf("{"), worldJs.lastIndexOf("}") + 1));
const ALIASES = { Macedonia: "North Macedonia" }; // noms différents entre les deux jeux de données
const index = {};
const missing = [];
for (const g of world.objects.countries.geometries) {
  const name = g.properties.name;
  const key = String(g.id ?? name);
  const p = byName.get(name) || byName.get(ALIASES[name]);
  if (!p) { missing.push(name); continue; }
  index[key] = { a3: p.ADM0_A3, fr: p.NAME_FR || name, regions: available.has(p.ADM0_A3) };
}
fs.writeFileSync(path.join(outDir, "index.js"), `window.REGION_INDEX = ${JSON.stringify(index)};\n`);

console.log(`${available.size} pays avec régions, ${(total / 1e6).toFixed(1)} Mo au total`);
console.log(`${Object.keys(index).length} pays de la carte reliés`);
console.log(`${cityCount} villes réparties dans ${cities.size} pays`);
if (missing.length) console.log("Sans correspondance :", missing.join(", "));
