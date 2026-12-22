// Prépare la texture de relief (couleurs du terrain + montagnes + eau) pour la carte.
//
// Usage : node scripts/build-relief.mjs <HYP_50M_SR_W.tif> [largeur]
//   Image source : Natural Earth "Cross Blended Hypso with Shaded Relief and Water"
//   (https://www.naturalearthdata.com, domaine public), en projection équirectangulaire.
//
// Produit lib/relief.jpg : la même image reprojetée en Mercator, recadrée sur la bande
// de latitudes de la carte (LAT_TOP -> LAT_BOTTOM, mêmes valeurs que dans app.js).

import path from "node:path";
import sharp from "sharp";

const LAT_TOP = 84, LAT_BOTTOM = -60;
const src = process.argv[2];
const W = +(process.argv[3] || 8192);
if (!src) {
  console.error("Usage : node scripts/build-relief.mjs <HYP_50M_SR_W.tif> [largeur]");
  process.exit(1);
}

sharp.cache(false);
const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const H = Math.round((W * (mercY(LAT_TOP) - mercY(LAT_BOTTOM))) / (2 * Math.PI));

// 1) Mise à la largeur voulue (la hauteur suit : 1 px = même pas en latitude qu'en longitude)
const srcH = W / 2;
const { data, info } = await sharp(src, { limitInputPixels: false })
  .removeAlpha()
  .resize(W, srcH, { kernel: "lanczos3" })
  .raw()
  .toBuffer({ resolveWithObject: true });
const ch = info.channels;

// 2) Mercator : chaque ligne de sortie = une latitude ; on interpole entre deux lignes sources
const out = Buffer.alloc(W * H * 3);
for (let y = 0; y < H; y++) {
  const my = mercY(LAT_TOP) - ((y + 0.5) / H) * (mercY(LAT_TOP) - mercY(LAT_BOTTOM));
  const lat = (2 * Math.atan(Math.exp(my)) - Math.PI / 2) * (180 / Math.PI);
  const sy = Math.min(srcH - 1, Math.max(0, ((90 - lat) / 180) * srcH - 0.5));
  const y0 = Math.floor(sy), y1 = Math.min(srcH - 1, y0 + 1), f = sy - y0;
  for (let x = 0; x < W; x++) {
    const a = (y0 * W + x) * ch, b = (y1 * W + x) * ch, o = (y * W + x) * 3;
    for (let c = 0; c < 3; c++) out[o + c] = Math.round(data[a + c] * (1 - f) + data[b + c] * f);
  }
}

const dest = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, "$1")), "..", "lib", "relief.jpg");
await sharp(out, { raw: { width: W, height: H, channels: 3 } })
  .jpeg({ quality: 78, mozjpeg: true, chromaSubsampling: "4:2:0" })
  .toFile(dest);
console.log(`lib/relief.jpg : ${W} x ${H}`);
