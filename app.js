// ===== Configuration des statuts (modifie couleurs / libellés ici) =====
// Le statut d'un pays vient uniquement de ce qu'on y a peint (zones visitées / où l'on habite)
const STATUSES = {
  none:    { label: "Pas visité",  color: "#ffffff" },
  visited: { label: "Visité",      color: "#4cc38a" },
  lived:   { label: "J'y habite",  color: "#e5484d" },
};
// À changer quand on régénère les données (lib/regions, index des villes) : force le navigateur à les recharger
const DATA_VERSION = 2;
const OLD_STATUS_KEY = "map-visitor:countries"; // ancien statut choisi à la main (n'est plus utilisé)

// Bande de latitudes visible au dézoom max (la carte remplit alors toute la hauteur)
const LAT_TOP = 84;
const LAT_BOTTOM = -60;
const MAX_ZOOM = 40;
const START_LON = 10;   // longitude centrée à l'ouverture (Europe / Afrique)
const DETAIL_ZOOM = 2.5; // en dessous : carte allégée (plus fluide), au-dessus : carte détaillée

const BORDER_WIDTH = 0.6;  // en pixels écran, quel que soit le zoom

// ===== Thèmes clair / sombre =====
// land = pays non visités, ocean = fond de mer, socket = trace laissée par le pays en focus
const THEMES = {
  light: {
    land: "#ffffff", ocean: "#f1f5f8", border: "#000000", hover: "#ececec", socket: "#e4e4e4",
    ink: "#111111", outline: "#000000", regionBorder: "#9a9a9a", wish: "#cfc2f7",
    // Relief (lib/relief.jpg) posé sur toute la carte : mode de fusion + opacité
    relief: 0.42, reliefBlend: "multiply",
  },
  dark: {
    land: "#22252b", ocean: "#14171b", border: "#8b939d", hover: "#30343b", socket: "#2c3037",
    ink: "#f2f2f2", outline: "#c3c8cf", regionBorder: "#5d646e", wish: "#5d4f93",
    relief: 0.3, reliefBlend: "source-over",
  },
};
const THEME_KEY = "map-visitor:theme";
let theme = THEMES.light;

function storedTheme() {
  try { return localStorage.getItem(THEME_KEY); } catch { return null; }
}
function systemTheme() {
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
function themeName() { return document.documentElement.dataset.theme === "dark" ? "dark" : "light"; }

// Dégradé selon la part du pays visitée (zones coloriées dans le focus)
const PCT_LOW = "#d4f1e0";   // quelques %
const PCT_HIGH = "#137a48";  // 100 %
const PCT_GAMMA = 0.6;       // < 1 : les petits % ressortent déjà bien

// Réglages des animations
const INERTIA_FRICTION = 0.994; // plus proche de 1 = glisse plus longtemps
const WHEEL_SMOOTHING = 0.2;    // 0..1, plus petit = zoom molette plus doux
const COLOR_FADE_MS = 350;

// ===== État =====
const keyOf = (d) => String(d.id ?? d.properties.name); // certains territoires n'ont pas d'id

// Liste d'envies : pays où l'on veut aller (clé pays -> true)
const WISH_KEY = "map-visitor:wishlist";
const wishes = new Set(JSON.parse(localStorage.getItem(WISH_KEY) || "[]"));
const saveWishes = () => localStorage.setItem(WISH_KEY, JSON.stringify([...wishes]));

// Surface des terres émergées hors Antarctique (km²), pour le "% du monde"
const WORLD_LAND_KM2 = 134.9e6;
const countryKm2 = {}; // clé pays -> km² peints (dans le pays)

function renderStats() {
  const visited = Object.keys(countryPct).filter((k) => countryPct[k] > 0);
  const km2 = d3.sum(visited, (k) => countryKm2[k] || 0);
  const worldPct = (100 * km2) / WORLD_LAND_KM2;
  // L'astuce "clique sur un pays" disparaît dès qu'on a peint quelque chose
  document.getElementById("map-hint").classList.toggle("hidden", visited.length > 0 || paintStore.size > 0);
  const el = document.getElementById("stats");
  el.innerHTML = `<b>${visited.length}</b> pays<i>·</i><b>${(worldPct > 0 && worldPct < 0.1 ? worldPct.toFixed(2) : worldPct < 1 ? worldPct.toFixed(1) : Math.round(worldPct)).toString().replace(".", ",")} %</b> du monde`;
  el.title = `${visited.length} pays visités · ≈ ${formatKm2(km2)} km² peints` + (wishes.size ? ` · ${wishes.size} envie(s)` : "");
}

// Met à jour le % (et les km²) d'un pays après un changement de peinture
function setCountryPct(key, { pct, km2 }) {
  updateCountry(key, () => {
    if (pct > 0) { countryPct[key] = pct; countryKm2[key] = km2; }
    else { delete countryPct[key]; delete countryKm2[key]; }
  });
}

// ===== Carte (rendu Canvas) =====
const container = document.getElementById("map-container");
const tooltip = document.getElementById("tooltip");
const canvas = document.getElementById("map");
const ctx = canvas.getContext("2d", { alpha: false }); // opaque : le navigateur compose plus vite
const hitCtx = document.createElement("canvas").getContext("2d"); // pour tester "souris dans pays ?"
const sel = d3.select(canvas);
const fx = d3.select("#fx");

const projection = d3.geoMercator();
const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));

let width = 0, height = 0, dpr = 1;
let worldWidth = 0; // largeur d'un "tour du monde" à zoom 1
let transform = d3.zoomIdentity;
let hoveredKey = null;

// Deux niveaux de détail : { features: [{key, name, path, bbox}], borders: Path2D }
let geo = { hi: null, lo: null };
let rawFeatures = { hi: [], lo: [] };
let rawBorders = { hi: null, lo: null };

function buildLevel(level) {
  const p = d3.geoPath(projection).digits(2);
  const path = d3.geoPath(projection);
  const features = rawFeatures[level].map((f) => ({
    key: keyOf(f),
    name: window.REGION_INDEX?.[keyOf(f)]?.fr ?? f.properties.name,
    feature: f,
    path: new Path2D(p(f) || ""),
    bbox: path.bounds(f),
  }));
  // Toutes les terres en un seul tracé : fond et relief en un seul remplissage
  const land = new Path2D();
  for (const f of features) land.addPath(f.path);
  return { features, land, borders: new Path2D(p(rawBorders[level]) || "") };
}

// Très zoomé, l'image pleine résolution est découpée en tuiles créées à la demande : seules les tuiles
// visibles sont en mémoire (au lieu de l'image entière de 8192 px, ~180 Mo une fois décodée)
const RELIEF_TILE = 1024, RELIEF_MAX_TILES = 16;
const reliefTiles = new Map(); // "i,j" -> { bmp, used }
let reliefFrame = 0;
function reliefTile(i, j, sx, sy, sw, sh) {
  const id = i + "," + j;
  let tile = reliefTiles.get(id);
  if (!tile) {
    tile = { bmp: null, used: 0 };
    reliefTiles.set(id, tile);
    createImageBitmap(relief, sx, sy, sw, sh).then((bmp) => {
      if (reliefTiles.get(id) !== tile) return bmp.close(); // déjà évincée
      tile.bmp = bmp;
      requestDraw();
    }).catch(() => reliefTiles.delete(id));
    // Trop de tuiles : on libère les moins récemment affichées
    if (reliefTiles.size > RELIEF_MAX_TILES) {
      const old = [...reliefTiles].filter(([, t]) => t.used < reliefFrame).sort((a, b) => a[1].used - b[1].used);
      for (const [k, t] of old.slice(0, reliefTiles.size - RELIEF_MAX_TILES)) { t.bmp?.close(); reliefTiles.delete(k); }
    }
  }
  tile.used = reliefFrame;
  return tile.bmp;
}

// Dessine le relief sur la partie visible [x0,x1]x[y0,y1] (coordonnées "monde") d'une copie du monde
function drawRelief(x0, x1, y0, y1, reliefH, period) {
  const big = reliefLevels[reliefLevels.length - 1];
  if (period * dpr <= big.width * 1.25) {
    const lvl = reliefLevels.find((im) => im.width >= period * dpr) || big;
    ctx.drawImage(lvl, 0, 0, worldWidth, reliefH);
    return;
  }
  const IW = relief.naturalWidth, IH = relief.naturalHeight;
  const ax = worldWidth / IW, ay = reliefH / IH, b = big.width / IW;
  const i0 = Math.max(0, Math.floor(x0 / ax / RELIEF_TILE)), i1 = Math.min(Math.ceil(IW / RELIEF_TILE) - 1, Math.floor(x1 / ax / RELIEF_TILE));
  const j0 = Math.max(0, Math.floor(y0 / ay / RELIEF_TILE)), j1 = Math.min(Math.ceil(IH / RELIEF_TILE) - 1, Math.floor(y1 / ay / RELIEF_TILE));
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
    const sx = i * RELIEF_TILE, sy = j * RELIEF_TILE;
    const sw = Math.min(RELIEF_TILE, IW - sx), sh = Math.min(RELIEF_TILE, IH - sy);
    const bmp = reliefTile(i, j, sx, sy, sw, sh);
    if (bmp) ctx.drawImage(bmp, sx * ax, sy * ay, sw * ax, sh * ay);
    else ctx.drawImage(big, sx * b, sy * b, sw * b, sh * b, sx * ax, sy * ay, sw * ax, sh * ay); // en attendant la tuile
  }
}

// ===== Relief : couleurs du terrain (vert / brun, montagnes) et de la mer, fixées à la carte =====
// Image Natural Earth reprojetée en Mercator sur la bande LAT_TOP..LAT_BOTTOM (scripts/build-relief.mjs)
const relief = new Image();
let reliefReady = false;
relief.src = "lib/relief.jpg";
// Versions réduites (comme des "mipmaps") : dézoomé, dessiner l'image en 8192 px coûte cher pour rien
let reliefLevels = [];
relief.decode().then(async () => {
  const sizes = [1024, 2048, 4096].filter((w) => w < relief.naturalWidth);
  reliefLevels = await Promise.all(sizes.map((w) => createImageBitmap(relief, {
    resizeWidth: w, resizeHeight: Math.round((w * relief.naturalHeight) / relief.naturalWidth), resizeQuality: "high",
  })));
  reliefReady = true;
  requestDraw();
  // Décodage de l'image pleine résolution en tâche de fond : pas d'à-coup au premier zoom profond
  (window.requestIdleCallback || setTimeout)(() => createImageBitmap(relief, 0, 0, 1, 1).then((b) => b.close()).catch(() => {}));
  if (focus.key && !focus.relief) setFocusRelief(); // pays ouvert avant la fin du chargement
}).catch((err) => console.warn("Relief indisponible", err));

// --- Animations de couleur (fondu quand on colorie un pays)
const colorAnims = new Map(); // key -> { from, to, start }

function colorOf(key, now) {
  const anim = colorAnims.get(key);
  if (anim) {
    const t = Math.min(1, (now - anim.start) / COLOR_FADE_MS);
    if (t >= 1) colorAnims.delete(key);
    else return d3.interpolateRgb(anim.from, anim.to)(d3.easeCubicOut(t));
  }
  return displayColor(key);
}

// Légende du dégradé (mêmes couleurs que la carte)
document.querySelector("#pct-legend .grad").style.background =
  `linear-gradient(to right, ${d3.range(0, 1.01, 0.1).map((t) => pctColor(t * 100)).join(",")})`;

// Pourcentage visité de chaque pays (calculé à partir des zones), clé pays -> 0..100
const countryPct = {};

// Statut d'un pays sur la carte du monde : visité (des zones peintes, couleur selon le %),
// envie d'y aller, ou pas visité. "J'y habite" ne se voit que dans le focus du pays.
function effectiveStatus(key) {
  if (countryPct[key] > 0) return "visited";
  if (wishes.has(key)) return "wish";
  return "none";
}

function pctColor(pct) {
  return d3.interpolateLab(PCT_LOW, PCT_HIGH)(Math.pow(Math.min(pct, 100) / 100, PCT_GAMMA));
}

function displayColor(key) {
  const status = effectiveStatus(key);
  if (status === "visited") return pctColor(countryPct[key]);
  if (status === "wish") return theme.wish;
  return STATUSES.none.color;
}

// Change le statut ou le % d'un pays et fait un fondu vers sa nouvelle couleur
function updateCountry(key, change) {
  const from = colorOf(key, performance.now());
  change();
  const to = displayColor(key);
  if (from !== to) colorAnims.set(key, { from, to, start: performance.now() });
  renderStats();
  requestDraw();
}

function hoverShade(color) {
  if (color === STATUSES.none.color) return theme.hover;
  return themeName() === "dark" ? d3.color(color).brighter(0.4).formatHex() : d3.color(color).darker(0.35).formatHex();
}

// --- Dessin, regroupé en une seule fois par frame
let drawPending = false;
function requestDraw() {
  if (drawPending) return;
  drawPending = true;
  requestAnimationFrame(draw);
}

function draw(now) {
  drawPending = false;
  const t = transform;
  const level = t.k < DETAIL_ZOOM ? geo.lo : geo.hi;
  if (!level) return;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = theme.ocean;
  ctx.fillRect(0, 0, width, height);

  const period = worldWidth * t.k;
  const reliefH = projection.scale() * (mercY(LAT_TOP) - mercY(LAT_BOTTOM)); // hauteur du monde à zoom 1
  reliefFrame++;
  // Zone visible, en coordonnées "monde" (pour ne dessiner que ce qui se voit)
  const y0 = -t.y / t.k, y1 = (height - t.y) / t.k;

  for (let ox = t.x; ox < width; ox += period) {
    const x0 = -ox / t.k, x1 = (width - ox) / t.k;
    ctx.setTransform(dpr * t.k, 0, 0, dpr * t.k, dpr * ox, dpr * t.y);

    // 1) Terres, puis couleurs des pays
    ctx.fillStyle = theme.land;
    ctx.fill(level.land);
    for (const f of level.features) {
      const [[bx0, by0], [bx1, by1]] = f.bbox;
      if (bx1 < x0 || bx0 > x1 || by1 < y0 || by0 > y1) continue;
      if (f.key === focus.key) { ctx.fillStyle = theme.socket; ctx.fill(f.path); continue; }
      let color = colorOf(f.key, now);
      const hovered = f.key === hoveredKey;
      if (color === STATUSES.none.color && !hovered) continue; // déjà de la couleur des terres
      if (hovered) color = hoverShade(color);
      ctx.fillStyle = color;
      ctx.fill(f.path);
    }

    // 2) Relief par-dessus tout (aussi les pays coloriés) : vert / brun et montagnes sur les terres,
    //    bleu léger sur la mer. Une seule image, sans découpe : c'est ce qui reste rapide.
    if (reliefReady) {
      ctx.globalCompositeOperation = theme.reliefBlend;
      ctx.globalAlpha = theme.relief;
      drawRelief(x0, x1, y0, y1, reliefH, period);
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
    }

    ctx.lineWidth = BORDER_WIDTH / t.k;
    ctx.strokeStyle = theme.border;
    ctx.stroke(level.borders);
  }

  if (colorAnims.size) requestDraw();
}

// --- Quel pays est sous la souris ? (toujours sur la carte détaillée, pour être précis)
function countryAt([mx, my]) {
  if (!geo.hi) return null;
  const t = transform;
  let wx = (mx - t.x) / t.k;
  wx = ((wx % worldWidth) + worldWidth) % worldWidth;
  const wy = (my - t.y) / t.k;
  for (const f of geo.hi.features) {
    const [[bx0, by0], [bx1, by1]] = f.bbox;
    if (wx < bx0 || wx > bx1 || wy < by0 || wy > by1) continue;
    if (hitCtx.isPointInPath(f.path, wx, wy)) return f;
  }
  return null;
}

// ===== Zoom / déplacement =====
const zoom = d3.zoom()
  .scaleExtent([1, MAX_ZOOM])
  .filter((e) => e.type !== "wheel" && !e.ctrlKey && e.button <= 1) // clic gauche ou molette ; le zoom molette est géré à la main
  .on("start", onZoomStart)
  .on("zoom", onZoom)
  .on("end", onZoomEnd);

sel.call(zoom).on("dblclick.zoom", null);

// Boucle horizontale : on ramène x dans un seul "tour du monde"
function wrap(t) {
  const period = worldWidth * t.k;
  const x = ((t.x % period) + period) % period - period; // x dans [-period, 0)
  return x === t.x ? t : d3.zoomIdentity.translate(x, t.y).scale(t.k);
}

function onZoom(event) {
  const raw = event.transform;
  const t = wrap(raw);
  if (t !== raw) canvas.__zoom = t; // on garde la version "repliée" pour la suite du geste

  // Suivi de la vitesse pendant un glisser (pour l'inertie)
  const src = event.sourceEvent;
  if (src && /move/.test(src.type) && raw.k === transform.k) {
    samples.push({ time: performance.now(), dx: raw.x - transform.x, dy: raw.y - transform.y });
    if (samples.length > 20) samples.shift();
  }
  transform = t;
  setHovered(null);
  requestDraw();
}

// ===== Inertie (la carte continue de glisser après un lâcher) =====
let samples = [];
let inertiaRaf = null;

function stopInertia() {
  if (inertiaRaf) cancelAnimationFrame(inertiaRaf);
  inertiaRaf = null;
}

function onZoomStart(event) {
  if (!event.sourceEvent) return; // events générés par nos propres animations
  stopInertia();
  stopWheel();
  samples = [];
  canvas.classList.add("dragging");
}

function onZoomEnd(event) {
  if (!event.sourceEvent) return;
  canvas.classList.remove("dragging");
  const now = performance.now();
  const recent = samples.filter((s) => now - s.time < 100);
  samples = [];
  if (recent.length < 2 || now - recent[recent.length - 1].time > 50) return; // lâché à l'arrêt

  const span = Math.max(16, now - recent[0].time);
  let vx = recent.reduce((a, s) => a + s.dx, 0) / span; // px / ms
  let vy = recent.reduce((a, s) => a + s.dy, 0) / span;
  const speed = Math.hypot(vx, vy);
  const MAX = 3;
  if (speed > MAX) { vx *= MAX / speed; vy *= MAX / speed; }
  if (speed < 0.1) return;

  let prev = now;
  const step = (time) => {
    const dt = Math.min(32, time - prev);
    prev = time;
    sel.call(zoom.translateBy, (vx * dt) / transform.k, (vy * dt) / transform.k);
    const decay = Math.pow(INERTIA_FRICTION, dt);
    vx *= decay; vy *= decay;
    inertiaRaf = Math.hypot(vx, vy) > 0.02 ? requestAnimationFrame(step) : null;
  };
  inertiaRaf = requestAnimationFrame(step);
}

// ===== Zoom molette fluide =====
let wheelTarget = null, wheelPoint = null, wheelRaf = null;

function stopWheel() {
  if (wheelRaf) cancelAnimationFrame(wheelRaf);
  wheelRaf = null;
  wheelTarget = null;
}

canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  stopInertia();
  const delta = -e.deltaY * (e.deltaMode === 1 ? 0.05 : e.deltaMode ? 1 : 0.002) * (e.ctrlKey ? 10 : 1);
  wheelTarget = Math.max(1, Math.min(MAX_ZOOM, (wheelTarget ?? transform.k) * Math.pow(2, delta)));
  wheelPoint = d3.pointer(e, canvas);
  if (!wheelRaf) wheelRaf = requestAnimationFrame(stepWheel);
}, { passive: false });

function stepWheel() {
  const k = transform.k;
  const done = Math.abs(Math.log(wheelTarget / k)) < 0.002;
  const next = done ? wheelTarget : k * Math.pow(wheelTarget / k, WHEEL_SMOOTHING);
  sel.call(zoom.scaleTo, next, wheelPoint);
  if (done) { wheelRaf = null; wheelTarget = null; }
  else wheelRaf = requestAnimationFrame(stepWheel);
}

// ===== Mise en page =====
function layout() {
  const rect = container.getBoundingClientRect();
  width = rect.width;
  height = rect.height;
  dpr = Math.min(2, window.devicePixelRatio || 1); // au-delà de 2, aucune différence visible mais 2x plus de pixels
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  canvas.style.width = width + "px";
  canvas.style.height = height + "px";
  fcanvas.width = Math.round(width * dpr);
  fcanvas.height = Math.round(height * dpr);

  // Échelle choisie pour que [LAT_TOP, LAT_BOTTOM] remplisse exactement la hauteur à zoom 1
  const scale = height / (mercY(LAT_TOP) - mercY(LAT_BOTTOM));
  worldWidth = 2 * Math.PI * scale;
  projection.scale(scale).translate([worldWidth / 2, scale * mercY(LAT_TOP)]);
  zoom
    .translateExtent([[-1e9, 0], [1e9, height]])
    .extent([[0, 0], [width, height]]);

  geo = { hi: buildLevel("hi"), lo: buildLevel("lo") };
  resetView(0);
}

function startTransform() {
  return d3.zoomIdentity.translate(width / 2 - projection([START_LON, 0])[0], 0);
}

function resetView(duration = 600) {
  stopInertia(); stopWheel();
  if (!duration) sel.call(zoom.transform, startTransform());
  else sel.transition().duration(duration).ease(d3.easeCubicInOut).call(zoom.transform, startTransform());
}

// ===== Interaction pays =====
function setHovered(key) {
  if (key === hoveredKey) return;
  hoveredKey = key;
  canvas.classList.toggle("hovering", !!key);
  if (!key) tooltip.classList.remove("visible");
  requestDraw();
}

// Survol : un seul test par frame, même si la souris envoie plus d'événements
let hoverEvent = null;
canvas.addEventListener("mousemove", (e) => {
  if (canvas.classList.contains("dragging") || inertiaRaf || wheelRaf) return;
  if (!hoverEvent) requestAnimationFrame(() => {
    const ev = hoverEvent;
    hoverEvent = null;
    if (focus.key) return;
    const f = countryAt(d3.pointer(ev, canvas));
    setHovered(f?.key ?? null);
    if (f) showTooltip(ev, f);
  });
  hoverEvent = e;
});
canvas.addEventListener("mouseleave", () => setHovered(null));

// d3-zoom bloque automatiquement le "click" qui suit un glisser
canvas.addEventListener("click", (e) => {
  if (focus.key) return;
  const point = d3.pointer(e, canvas);
  const f = countryAt(point);
  if (!f) return;
  ripple(point, theme.ink);
  openFocus(f, point);
});

function ripple([x, y], color) {
  fx.append("circle")
    .attr("cx", x).attr("cy", y).attr("r", 2)
    .attr("fill", "none").attr("stroke", color).attr("stroke-width", 3)
    .attr("opacity", 0.9)
    .transition().duration(600).ease(d3.easeCubicOut)
    .attr("r", 34).attr("stroke-width", 0.5).attr("opacity", 0)
    .remove();
}

function showTooltip(event, f) {
  const pct = countryPct[f.key];
  const status = pct > 0 ? `${formatPct(pct)} visité` : wishes.has(f.key) ? "☆ Envie d'y aller" : "Pas visité";
  showTooltipText(event, `${f.name} <span class="status">· ${status}</span>`);
}

function showTooltipText(event, html) {
  const [x, y] = d3.pointer(event, container);
  tooltip.innerHTML = html;
  tooltip.style.left = x + "px";
  tooltip.style.top = y + "px";
  tooltip.classList.add("visible");
}

// ===== Mode focus =====
// Le pays en focus est dessiné sur un canvas (comme la carte du monde) : très zoomé, on ne dessine
// que ce qui est à l'écran. En SVG, le navigateur devait redessiner d'énormes calques à chaque image.
// Seuls les villes, les ondes et le cercle du pinceau restent en SVG (légers).
const focusEl = document.getElementById("focus");
const fcanvas = focusEl.querySelector(".focus-canvas");
const fctx = fcanvas.getContext("2d");
const focusSvg = d3.select(focusEl).select(".focus-svg");
const citiesG = focusSvg.select(".focus-cities");
const focusFx = focusSvg.select(".focus-fx");
const focusCard = focusEl.querySelector(".focus-card");
const focusName = focusEl.querySelector(".focus-name");
const regionBrushEl = focusEl.querySelector(".region-brush");
const progressBar = focusEl.querySelector(".progress-bar");
const progressLabel = focusEl.querySelector(".progress-label");

const focus = {
  key: null, start: null, end: null, local: null, busy: false,
  proj: null, fitBox: null, regions: [], session: 0, pct: 0, main: null, relief: false,
};

// Ce qu'il y a à dessiner (en coordonnées "locales" de la projection du pays, des Path2D)
const fl = {
  state: null,            // position actuelle du pays : { cx, cy, s } (vol d'ouverture / fermeture)
  base: null,             // pays entier, couleur unie (pendant le vol)
  main: null,             // partie principale (découpe du relief)
  land: null,             // zones principales fusionnées (fond + découpe de la peinture)
  borders: null,          // limites entre zones
  outline: null,          // contour extérieur
  paint: [],              // [{ color, path }] : une forme par couleur
  live: [],               // morceaux ajoutés pendant un coup de pinceau
  relief: null,           // { canvas, x, y, w, h }
  baseA: 1, layersA: 0, shadow: 0, // opacités animées
};

let fPending = false;
function requestFocusDraw() {
  if (fPending) return;
  fPending = true;
  requestAnimationFrame(drawFocus);
}

// Matrice locale -> écran : vol (cx, cy, s) puis zoom du focus (focusT)
function focusMatrix() {
  const st = fl.state || focus.end, k = focusT.k, [lx, ly] = focus.local;
  return { a: k * st.s, e: k * (st.cx - st.s * lx) + focusT.x, f: k * (st.cy - st.s * ly) + focusT.y };
}

function drawFocus() {
  fPending = false;
  const c = fctx, r = Math.min(2, window.devicePixelRatio || 1);
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, fcanvas.width, fcanvas.height);
  if (!focus.key || !fl.base) return;
  const { a, e, f } = focusMatrix();
  c.setTransform(r * a, 0, 0, r * a, r * e, r * f);
  const px = 1 / a; // 1 pixel écran, en unités locales (traits d'épaisseur constante)
  c.lineJoin = "round";

  // Ombre portée (seulement au repos ou pendant le vol : elle coûte cher à recalculer)
  const shadowed = (path) => {
    if (fl.shadow > 0.01) {
      c.shadowColor = `rgba(0,0,0,${0.28 * fl.shadow})`;
      c.shadowBlur = 28 * r * fl.shadow;
      c.shadowOffsetY = 22 * r * fl.shadow;
    }
    c.fill(path);
    c.shadowColor = "transparent";
  };

  // 1) Pays "plein" (pendant le vol, et tant que les zones ne sont pas chargées)
  if (fl.baseA > 0.01) {
    c.globalAlpha = fl.baseA;
    c.fillStyle = displayColor(focus.key);
    shadowed(fl.base);
    c.lineWidth = 1.2 * px;
    c.strokeStyle = theme.outline;
    c.stroke(fl.base);
  }

  // 2) Zones : fond, peinture découpée au contour du pays, zone survolée
  if (fl.layersA > 0.01 && fl.land) {
    c.globalAlpha = fl.layersA;
    c.fillStyle = theme.land;
    shadowed(fl.land);
    c.save();
    c.clip(fl.land);
    for (const p of fl.paint) { c.fillStyle = p.color; c.fill(p.path); }
    for (const p of fl.live) { c.fillStyle = p.color; c.fill(p.path); }
    c.restore();
  }

  // 3) Relief par-dessus (aussi sur la peinture), découpé au pays
  if (fl.relief && fl.main) {
    c.save();
    c.clip(fl.main);
    c.globalCompositeOperation = theme.reliefBlend;
    c.globalAlpha = theme.relief * Math.max(fl.baseA, fl.layersA);
    const R = fl.relief;
    c.drawImage(R.canvas, R.x, R.y, R.w, R.h);
    c.restore();
  }

  // 4) Limites des zones puis contour
  if (fl.layersA > 0.01 && fl.borders) {
    c.globalAlpha = fl.layersA;
    c.lineWidth = 0.6 * px;
    c.strokeStyle = theme.regionBorder;
    c.stroke(fl.borders);
    c.lineWidth = 1.2 * px;
    c.strokeStyle = theme.outline;
    c.stroke(fl.outline);
  }
  c.globalAlpha = 1;
}

// Petites animations de valeurs (opacités, ombre) pour le canvas du focus
const fTweens = new Map();
function tweenFl(prop, to, duration, delay = 0) {
  fTweens.get(prop)?.stop();
  const from = fl[prop];
  if (duration <= 0) { fl[prop] = to; requestFocusDraw(); return; }
  const timer = d3.timer((el) => {
    const t = Math.max(0, Math.min(1, (el - delay) / duration));
    fl[prop] = from + (to - from) * d3.easeCubicOut(t);
    requestFocusDraw();
    if (t >= 1) { timer.stop(); fTweens.delete(prop); }
  });
  fTweens.set(prop, timer);
}

// Vol du pays d'un état { cx, cy, s } à un autre : centre en ligne droite, échelle en géométrique
let flightTimer = null;
function fly(a, b, duration, ease) {
  flightTimer?.stop();
  return new Promise((resolve) => {
    flightTimer = d3.timer((el) => {
      const t = Math.min(1, el / duration), k = ease(t);
      fl.state = { cx: a.cx + (b.cx - a.cx) * k, cy: a.cy + (b.cy - a.cy) * k, s: a.s * Math.pow(b.s / a.s, k) };
      requestFocusDraw();
      if (t >= 1) { flightTimer.stop(); flightTimer = null; resolve(); }
    });
  });
}

// Relief du pays en focus : on découpe dans lib/relief.jpg le rectangle qui couvre le pays
// (dans la projection centrée sur le pays) ; il est dessiné découpé au contour du pays.
function setFocusRelief() {
  if (!reliefReady || !focus.proj || !focus.main) return;
  const proj = focus.proj, S = proj.scale(), lam0 = (-proj.rotate()[0] * Math.PI) / 180;
  const geoPath = d3.geoPath(proj);
  fl.main = new Path2D(geoPath(focus.main) || "");

  let [[x0, y0], [x1, y1]] = geoPath.bounds(focus.main);
  const px = (x1 - x0) * 0.03, py = (y1 - y0) * 0.03;
  x0 -= px; x1 += px; y0 -= py; y1 += py;

  const IW = relief.naturalWidth, IH = relief.naturalHeight;
  const M0 = mercY(LAT_TOP), M1 = mercY(LAT_BOTTOM);
  const toPx = (x) => ((x / S + lam0 + Math.PI) / (2 * Math.PI)) * IW;
  const toPy = (y) => ((M0 + y / S) / (M0 - M1)) * IH;
  const sx = toPx(x0), sy = toPy(y0), sw = toPx(x1) - sx, sh = toPy(y1) - sy;
  const f = Math.min(1, 2048 / Math.max(sw, sh));
  const cv = document.createElement("canvas");
  cv.width = Math.max(1, Math.ceil(sw * f));
  cv.height = Math.max(1, Math.ceil(sh * f));
  const g = cv.getContext("2d");
  g.scale(f, f);
  g.translate(-sx, -sy);
  for (const o of [-IW, 0, IW]) if (sx < o + IW && sx + sw > o) g.drawImage(relief, o, 0); // le pays peut chevaucher 180°

  fl.relief = { canvas: cv, x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  focus.relief = true;
  requestFocusDraw();
}

// L'ombre portée est recalculée à chaque image : on l'enlève quand on zoome ou qu'on peint
function updateShadow() {
  if (focus.busy || !focus.key) return;
  const on = focusT.k < 1.001 && !paint.active ? 1 : 0;
  if (on !== fl.shadow) tweenFl("shadow", on, on ? 200 : 0);
}

// --- Peinture : grille d'hexagones H3 (résolution 6 ≈ 3,7 km de côté, ~32 km² par hexagone)
const PAINT_RES = 6;
const EARTH_KM = 6371.0088;
const CELL_SPACING_KM = h3.getHexagonEdgeLengthAvg(PAINT_RES, "km") * Math.sqrt(3); // entre 2 centres
const PAINT_STORAGE_KEY = "map-visitor:cells";
const PAINT_STATUSES = ["visited", "lived"];

// En mémoire : clé pays -> Map(hexagone -> "visited" | "lived")
const paintStore = new Map();
const livedFlag = new Map(); // clé pays -> au moins un hexagone "j'y habite" ?

(function loadPaint() {
  const saved = JSON.parse(localStorage.getItem(PAINT_STORAGE_KEY) || "{}");
  for (const [key, byStatus] of Object.entries(saved)) {
    const cells = new Map();
    for (const status of PAINT_STATUSES) {
      for (const c of h3.uncompactCells(byStatus[status] || [], PAINT_RES)) cells.set(c, status);
    }
    if (cells.size) { paintStore.set(key, cells); refreshLived(key); }
  }
})();

// Sauvegarde compressée (les grandes surfaces peintes prennent peu de place)
let paintSaveTimer = null;
function savePaint() {
  clearTimeout(paintSaveTimer);
  paintSaveTimer = setTimeout(() => {
    const out = {};
    for (const [key, cells] of paintStore) {
      const byStatus = {};
      for (const status of PAINT_STATUSES) {
        const list = [...cells].filter(([, s]) => s === status).map(([c]) => c);
        if (list.length) byStatus[status] = h3.compactCells(list);
      }
      if (Object.keys(byStatus).length) out[key] = byStatus;
    }
    localStorage.setItem(PAINT_STORAGE_KEY, JSON.stringify(out));
  }, 400);
}

function cellsOf(key, create = false) {
  let cells = paintStore.get(key);
  if (!cells && create) { cells = new Map(); paintStore.set(key, cells); }
  return cells;
}

function refreshLived(key) {
  const cells = paintStore.get(key);
  let lived = false;
  if (cells) for (const s of cells.values()) if (s === "lived") { lived = true; break; }
  livedFlag.set(key, lived);
  if (cells && !cells.size) paintStore.delete(key);
}

// --- Géographie d'un pays pour le calcul du % : zones principales + surface totale
// "inside" garde en cache la surface (km²) de chaque hexagone dans le pays (0 = en mer / dehors)
const countryGeo = new Map();
function buildCountryGeo(key, regions) {
  const info = {
    regions: regions.map((r) => ({ ...r, bounds: d3.geoBounds(r.feature) })),
    totalKm2: d3.sum(regions, (r) => r.area) * EARTH_KM * EARTH_KM,
    inside: new Map(),
  };
  countryGeo.set(key, info);
  return info;
}

function cellAreaInside(info, cell) {
  let area = info.inside.get(cell);
  if (area !== undefined) return area;
  const [lat, lng] = h3.cellToLatLng(cell);
  area = 0;
  for (const r of info.regions) {
    const [[w, s], [e, n]] = r.bounds;
    if (lat < s || lat > n) continue;
    if (w <= e ? lng < w || lng > e : lng < w && lng > e) continue;
    if (d3.geoContains(r.feature, [lng, lat])) { area = h3.cellArea(cell, "km2"); break; }
  }
  info.inside.set(cell, area);
  return area;
}

// % visité = surface des hexagones peints (dans le pays) / surface du pays
function computePct(key) {
  const info = countryGeo.get(key);
  const cells = paintStore.get(key);
  if (!info || !cells || !info.totalKm2) return { pct: 0, km2: 0 };
  let km2 = 0;
  for (const c of cells.keys()) km2 += cellAreaInside(info, c);
  return { pct: Math.min(100, (100 * km2) / info.totalKm2), km2 };
}


// --- Ancien format (zones cliquées, étape 2) -> conversion en hexagones, une seule fois
// Hexagones d'une zone (pour convertir les anciennes zones cliquées en peinture)
function regionCells(region) {
  if (!region.cells) {
    const g = region.feature.geometry;
    const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
    const set = new Set();
    for (const poly of polys) for (const c of h3.polygonToCells(poly, PAINT_RES, true)) set.add(c);
    if (!set.size) { const [lng, lat] = d3.geoCentroid(region.feature); set.add(h3.latLngToCell(lat, lng, PAINT_RES)); }
    region.cells = [...set];
  }
  return region.cells;
}

const REGION_STORAGE_KEY = "map-visitor:regions";
let regionStatus = JSON.parse(localStorage.getItem(REGION_STORAGE_KEY) || "{}");
const saveRegions = () => localStorage.setItem(REGION_STORAGE_KEY, JSON.stringify(regionStatus));

function migrateRegions(key, regionFeatures) {
  const old = regionStatus[key];
  if (!old) return;
  const cells = cellsOf(key, true);
  for (const r of regionFeatures) {
    const status = old[r.properties.adm1_code];
    if (status) for (const c of regionCells({ feature: r })) cells.set(c, status);
  }
  delete regionStatus[key];
  saveRegions();
  refreshLived(key);
  savePaint();
}

// Chargement à la demande du fichier de zones d'un pays (lib/regions/XXX.js)
const regionCache = new Map();
function loadRegions(a3) {
  if (!regionCache.has(a3)) {
    regionCache.set(a3, new Promise((resolve, reject) => {
      if (window.REGIONS?.[a3]) return resolve(window.REGIONS[a3]);
      const s = document.createElement("script");
      s.src = `lib/regions/${a3}.js?v=${DATA_VERSION}`;
      s.onload = () => resolve(window.REGIONS[a3]);
      s.onerror = () => { regionCache.delete(a3); reject(new Error("zones introuvables : " + a3)); };
      document.head.appendChild(s);
    }));
  }
  return regionCache.get(a3);
}

// Partie "principale" d'un pays : on ignore les territoires lointains (ex. Guyane pour la France)
// pour que le focus cadre bien le pays.
function mainPart(feature) {
  const g = feature.geometry;
  if (!g || g.type !== "MultiPolygon" || g.coordinates.length < 2) return feature;
  const parts = g.coordinates.map((coordinates) => {
    const poly = { type: "Polygon", coordinates };
    return { coordinates, area: d3.geoArea(poly), centroid: d3.geoCentroid(poly) };
  }).sort((a, b) => b.area - a.area);
  const big = parts[0];
  const near = Math.max(2.5 * Math.sqrt(big.area / Math.PI), 0.1); // en radians
  const kept = [big];
  const rest = parts.slice(1);
  for (let changed = true; changed;) {
    changed = false;
    for (let i = rest.length - 1; i >= 0; i--) {
      const p = rest[i];
      if (p.area >= 0.2 * big.area || kept.some((k) => d3.geoDistance(k.centroid, p.centroid) < near)) {
        kept.push(p); rest.splice(i, 1); changed = true;
      }
    }
  }
  return { type: "Feature", geometry: { type: "MultiPolygon", coordinates: kept.map((k) => k.coordinates) } };
}

// Un "état" = { cx, cy, s } : centre du pays à l'écran + échelle (voir fly()).

function openFocus(f, [mx, my]) {
  if (focus.busy) return;
  stopInertia(); stopWheel();
  setHovered(null);
  const session = ++focus.session;
  const info = window.REGION_INDEX?.[f.key];

  // La carte d'infos est affichée tout de suite pour connaître sa hauteur
  focus.key = f.key;
  focus.feature = f.feature;
  focus.a3 = info?.a3;
  focus.busy = true;
  focusName.textContent = f.name;
  renderRegionBrush();
  renderWish();
  renderUndo();
  resetRegionsUI(info ? "Chargement des zones…" : "Pas de zones disponibles pour ce pays");
  focusEl.hidden = false;

  const t = transform;
  const S0 = projection.scale();
  const main = mainPart(f.feature);

  // Projection centrée sur le pays : la Russie ou les Fidji ne sont plus coupées en deux à 180°
  const [lon0] = d3.geoCentroid(main);
  const local = d3.geoMercator().rotate([-lon0, 0]).translate([0, 0]);
  const [[bx0, by0], [bx1, by1]] = d3.geoPath(local.scale(S0)).bounds(main);

  // Taille finale : le pays remplit l'espace libre à côté du panneau (à droite, ou en bas sur petit écran)
  const M = 28;
  const side = focusCard.offsetLeft > width * 0.5;
  const box = side
    ? { x0: M, y0: focusCard.offsetTop, x1: focusCard.offsetLeft - M, y1: height - M } // sous l'en-tête
    : { x0: width * 0.075, y0: M + 47, x1: width * 0.925, y1: focusCard.offsetTop - M };
  const availW = Math.max(120, box.x1 - box.x0), availH = Math.max(120, box.y1 - box.y0);
  const fit = Math.min(availW / Math.max(bx1 - bx0, 1e-6), availH / Math.max(by1 - by0, 1e-6), 3000);

  // On dessine le pays directement à sa taille finale (net à l'arrivée)
  local.scale(S0 * fit);
  focus.proj = local;
  const geoPath = d3.geoPath(local);
  focus.fitBox = geoPath.bounds(main);
  const [[x0, y0], [x1, y1]] = focus.fitBox;
  focus.local = [(x0 + x1) / 2, (y0 + y1) / 2];
  focus.main = main;
  fl.base = new Path2D(geoPath(f.feature) || "");
  setFocusRelief();

  // Position de départ = là où le pays est affiché sur la carte (dans la copie cliquée)
  const period = worldWidth * t.k;
  let sx = t.x + projection([lon0, 0])[0] * t.k;      // écran x de lon0
  sx += Math.round((mx - sx) / period) * period;       // copie la plus proche du clic
  const sy = t.y + projection.translate()[1] * t.k;     // écran y de l'équateur
  const s0 = t.k / fit;
  focus.start = { cx: sx + s0 * focus.local[0], cy: sy + s0 * focus.local[1], s: s0 };
  focus.end = { cx: (box.x0 + box.x1) / 2, cy: (box.y0 + box.y1) / 2, s: 1 };
  const lift = { ...focus.start, s: s0 * 1.08 };

  resetFocusZoom();
  citiesG.selectAll("*").remove();
  focusCities = [];
  fl.state = focus.start;
  tweenFl("baseA", 1, 0);
  tweenFl("shadow", 0, 0);
  focusEl.getBoundingClientRect(); // force le navigateur à appliquer l'état initial avant l'animation
  focusEl.classList.add("open");
  canvas.classList.add("blurred");
  container.classList.add("focused");
  requestDraw();

  // 1) le pays se décolle (l'ombre apparaît), 2) il s'envole au centre en grandissant
  tweenFl("shadow", 1, 180);
  const landed = fly(focus.start, lift, 180, d3.easeCubicOut)
    .then(() => fly(lift, focus.end, 750, d3.easeCubicInOut))
    .then(() => { fl.state = null; focus.busy = false; updateShadow(); });

  // 3) une fois posé (et les données chargées), on affiche les zones
  if (info) {
    Promise.all([loadRegions(info.a3), landed])
      .then(([topo]) => showRegions(topo, session))
      .catch((err) => {
        console.warn(err);
        if (session === focus.session) progressLabel.textContent = "Impossible de charger les zones";
      });
  }
}

// Zones de la partie principale du pays (pas les territoires lointains), avec leur surface
function mainRegions(countryFeature, regionFeatures) {
  const main = mainPart(countryFeature);
  const proj = d3.geoMercator().rotate([-d3.geoCentroid(main)[0], 0]);
  const [[x0, y0], [x1, y1]] = d3.geoPath(proj).bounds(main);
  const mx = (x1 - x0) * 0.1, my = (y1 - y0) * 0.1;
  return regionFeatures
    .filter((r) => {
      const c = proj(d3.geoCentroid(r));
      return c && c[0] >= x0 - mx && c[0] <= x1 + mx && c[1] >= y0 - my && c[1] <= y1 + my;
    })
    .map((r) => ({
      id: r.properties.adm1_code,
      name: r.properties.name_fr || r.properties.name,
      area: d3.geoArea(r),
      feature: r,
    }));
}

const formatPct = (v) => (v > 0 && v < 1 ? v.toFixed(1) : Math.round(v)) + " %";

function showRegions(topo, session) {
  if (session !== focus.session || !focus.key) return;
  const obj = topo.objects[Object.keys(topo.objects)[0]];
  const all = topojson.feature(topo, obj).features;

  migrateRegions(focus.key, all);
  focus.regions = mainRegions(focus.feature, all);
  buildCountryGeo(focus.key, focus.regions);

  const geoPath = d3.geoPath(focus.proj);
  fl.outline = new Path2D(geoPath(topojson.mesh(topo, obj, (a, b) => a === b)) || "");
  fl.borders = new Path2D(geoPath(topojson.mesh(topo, obj, (a, b) => a !== b)) || "");

  // Fond des zones = leur fusion ; la peinture y est découpée (les hexagones ne débordent pas en mer)
  const mainIds = new Set(focus.regions.map((r) => r.id));
  fl.land = new Path2D(geoPath(topojson.merge(topo, obj.geometries.filter((g) => mainIds.has(g.properties.adm1_code)))) || "");
  renderPaint();

  // Fondu : le pays "plein" laisse place à son découpage en zones
  tweenFl("layersA", 1, 450);
  tweenFl("baseA", 0, 450);

  // Villes : elles apparaissent une fois le pays posé, puis suivent le zoom
  prepareCities(focus.a3);
  citiesG.interrupt().attr("opacity", 1);
  renderCities();
  updateProgress();
}

// Pourcentage visité = surface peinte / surface du pays
const formatKm2 = (v) => Math.round(v).toLocaleString("fr-FR");
function updateProgress(animate = true, live = false) {
  if (!focus.regions.length) return;
  const key = focus.key;
  const { pct, km2 } = computePct(key);
  progressBar.style.width = pct + "%";
  progressBar.style.background = pct > 0 ? pctColor(pct) : PCT_LOW;

  const from = focus.pct;
  focus.pct = pct;
  const rest = km2 > 0 ? `visité · ≈ ${formatKm2(km2)} km²` : "visité";
  const label = d3.select(progressLabel).interrupt();
  if (animate) {
    label.transition().duration(600).ease(d3.easeCubicOut)
      .tween("text", () => (t) => { progressLabel.innerHTML = `<b>${formatPct(from + (pct - from) * t)}</b>${rest}`; });
  } else {
    progressLabel.innerHTML = `<b>${formatPct(pct)}</b>${rest}`;
  }

  // La carte du monde (floutée derrière) se met à jour à la fin du geste (la redessiner + la reflouter coûte cher)
  if (live) return;
  setCountryPct(key, { pct, km2 });
}

function resetRegionsUI(message) {
  focus.regions = [];
  focus.pct = 0;
  Object.assign(fl, { land: null, borders: null, outline: null, paint: [], live: [], relief: null, main: null });
  tweenFl("layersA", 0, 0);
  focus.relief = false;
  progressBar.style.width = "0%";
  d3.select(progressLabel).interrupt();
  progressLabel.textContent = message;
}

function renderRegionBrush() {
  regionBrushEl.innerHTML = "";
  for (const key of PAINT_STATUSES) {
    const st = STATUSES[key];
    const btn = document.createElement("button");
    btn.className = key === paint.status ? "active" : "";
    btn.innerHTML = `<span class="swatch" style="background:${st.color}"></span>${st.label}`;
    btn.onclick = () => { paint.status = key; renderRegionBrush(); };
    regionBrushEl.appendChild(btn);
  }
}

function focusRipple([x, y], color) {
  focusFx.append("circle")
    .attr("cx", x).attr("cy", y).attr("r", 2)
    .attr("fill", "none").attr("stroke", color).attr("stroke-width", 3)
    .attr("opacity", 0.9)
    .transition().duration(600).ease(d3.easeCubicOut)
    .attr("r", 30).attr("stroke-width", 0.5).attr("opacity", 0)
    .remove();
}

function closeFocus() {
  if (!focus.key || focus.busy) return;
  focus.busy = true;
  focus.session++;
  stopFocusMotion();
  tooltip.classList.remove("visible");
  citiesG.interrupt().transition().duration(150).attr("opacity", 0);

  // Si on avait zoomé dans le pays, on revient d'abord à la vue d'ensemble
  const zoomed = focusT.k !== 1 || focusT.x !== 0 || focusT.y !== 0;
  const unzoom = zoomed
    ? focusSel.transition().duration(350).ease(d3.easeCubicInOut).call(focusZoom.transform, d3.zoomIdentity).end().catch(() => {})
    : Promise.resolve();

  unzoom.then(() => {
    focusEl.classList.remove("open");
    canvas.classList.remove("blurred");
    container.classList.remove("focused");

    // Les zones s'effacent, le pays redevient "plein", puis il retourne à sa place
    tweenFl("layersA", 0, 200);
    tweenFl("baseA", 1, 200);
    tweenFl("shadow", 0, 600);
    fly(focus.end, focus.start, 600, d3.easeCubicInOut).then(() => {
      focusEl.hidden = true;
      focus.key = null;
      focus.busy = false;
      fl.state = null;
      fl.base = null;
      resetRegionsUI("");
      citiesG.selectAll("*").remove();
      requestFocusDraw();
      requestDraw();
    });
  });
}

function forceCloseFocus() {
  if (!focus.key) return;
  focus.session++;
  flightTimer?.stop();
  fl.state = null;
  fl.base = null;
  resetFocusZoom();
  citiesG.selectAll("*").remove();
  focusEl.hidden = true;
  focusEl.classList.remove("open");
  canvas.classList.remove("blurred");
  container.classList.remove("focused");
  focus.key = null;
  focus.busy = false;
  resetRegionsUI("");
}


// Écran -> coordonnées locales du pays ; zone sous la souris
function toLocal([px, py]) {
  return [(px - focusT.x) / focusT.k - (focus.end.cx - focus.local[0]), (py - focusT.y) / focusT.k - (focus.end.cy - focus.local[1])];
}
// Clic à côté du pays (outil Déplacer) -> fermer
fcanvas.addEventListener("click", (e) => {
  if (paint.tool !== "move" || focus.busy) return;
  const p = d3.pointer(e, focusEl);
  if (fl.base && !hitCtx.isPointInPath(fl.base, ...toLocal(p))) closeFocus();
});
focusEl.querySelector(".focus-close").addEventListener("click", closeFocus);
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !e.target.closest("input")) closeFocus(); });

// ===== Zoom dans le focus (molette fluide + glisser avec inertie) =====
const FOCUS_MAX_ZOOM = 25;
let focusT = d3.zoomIdentity;
let fSamples = [], fInertiaRaf = null;
let fWheelTarget = null, fWheelPoint = null, fWheelRaf = null;
const focusSel = d3.select(focusEl);

const focusZoom = d3.zoom()
  .scaleExtent([1, FOCUS_MAX_ZOOM])
  .filter((e) => !focus.busy && !e.target.closest(".focus-card") && e.type !== "wheel" && !e.ctrlKey &&
    // clic molette : on se déplace toujours, quel que soit l'outil ; clic gauche : avec "Déplacer" ou Espace
    (e.button === 1 || (!e.button && (paint.tool === "move" || paint.spaceDown))))
  .on("start", (e) => {
    if (!e.sourceEvent) return;
    stopFocusMotion();
    fSamples = [];
    focusEl.classList.add("panning");
  })
  .on("zoom", (e) => {
    const t = e.transform;
    const src = e.sourceEvent;
    if (src && /move/.test(src.type) && t.k === focusT.k) {
      fSamples.push({ time: performance.now(), dx: t.x - focusT.x, dy: t.y - focusT.y });
      if (fSamples.length > 20) fSamples.shift();
    }
    focusT = t;
    requestFocusDraw();
    updateShadow();
    scheduleCities();
  })
  .on("end", (e) => {
    if (!e.sourceEvent) return;
    focusEl.classList.remove("panning");
    const now = performance.now();
    const recent = fSamples.filter((s) => now - s.time < 100);
    fSamples = [];
    if (recent.length < 2 || now - recent[recent.length - 1].time > 50) return;
    const span = Math.max(16, now - recent[0].time);
    let vx = d3.sum(recent, (s) => s.dx) / span, vy = d3.sum(recent, (s) => s.dy) / span;
    const speed = Math.hypot(vx, vy);
    if (speed < 0.1) return;
    if (speed > 3) { vx *= 3 / speed; vy *= 3 / speed; }
    let prev = now;
    const step = (time) => {
      const dt = Math.min(32, time - prev);
      prev = time;
      focusSel.call(focusZoom.translateBy, (vx * dt) / focusT.k, (vy * dt) / focusT.k);
      const decay = Math.pow(INERTIA_FRICTION, dt);
      vx *= decay; vy *= decay;
      fInertiaRaf = Math.hypot(vx, vy) > 0.02 ? requestAnimationFrame(step) : null;
    };
    fInertiaRaf = requestAnimationFrame(step);
  });
focusSel.call(focusZoom).on("dblclick.zoom", null);
// Pas de défilement automatique du navigateur au clic molette (on s'en sert pour se déplacer)
for (const el of [canvas, focusEl]) el.addEventListener("mousedown", (e) => { if (e.button === 1) e.preventDefault(); });

function stopFocusMotion() {
  if (fInertiaRaf) cancelAnimationFrame(fInertiaRaf);
  if (fWheelRaf) cancelAnimationFrame(fWheelRaf);
  fInertiaRaf = fWheelRaf = fWheelTarget = null;
}

focusEl.addEventListener("wheel", (e) => {
  if (e.target.closest(".focus-card")) return;
  e.preventDefault();
  if (focus.busy || !focus.key) return;
  if (fInertiaRaf) { cancelAnimationFrame(fInertiaRaf); fInertiaRaf = null; }
  const delta = -e.deltaY * (e.deltaMode === 1 ? 0.05 : e.deltaMode ? 1 : 0.002) * (e.ctrlKey ? 10 : 1);
  fWheelTarget = Math.max(1, Math.min(FOCUS_MAX_ZOOM, (fWheelTarget ?? focusT.k) * Math.pow(2, delta)));
  fWheelPoint = d3.pointer(e, focusEl);
  if (!fWheelRaf) fWheelRaf = requestAnimationFrame(stepFocusWheel);
}, { passive: false });

function stepFocusWheel() {
  const k = focusT.k;
  const done = Math.abs(Math.log(fWheelTarget / k)) < 0.002;
  const next = done ? fWheelTarget : k * Math.pow(fWheelTarget / k, WHEEL_SMOOTHING);
  focusSel.call(focusZoom.scaleTo, next, fWheelPoint);
  if (done) { fWheelRaf = null; fWheelTarget = null; }
  else fWheelRaf = requestAnimationFrame(stepFocusWheel);
}

function resetFocusZoom() {
  stopFocusMotion();
  focusZoom.extent([[0, 0], [width, height]]).translateExtent([[0, 0], [width, height]]);
  focusSel.interrupt().call(focusZoom.transform, d3.zoomIdentity);
}

// ===== Villes (affichées seulement, pas cliquables) =====
// Les plus importantes d'abord ; plus on zoome, plus il y en a. Les noms ne se chevauchent pas.
let focusCities = [];
let citiesPending = false;
const CITY_FONT = 11;

function prepareCities(a3) {
  const list = window.CITIES?.[a3] || [];
  const [[x0, y0], [x1, y1]] = focus.fitBox;
  const mx = (x1 - x0) * 0.05, my = (y1 - y0) * 0.05;
  focusCities = [];
  for (const [lon, lat, name, pop, rank] of list) {
    const p = focus.proj([lon, lat]);
    if (!p || p[0] < x0 - mx || p[0] > x1 + mx || p[1] < y0 - my || p[1] > y1 + my) continue;
    focusCities.push({ id: `${name}|${lon}|${lat}`, x: p[0], y: p[1], name, pop, rank });
  }
}

function scheduleCities() {
  if (citiesPending) return;
  citiesPending = true;
  requestAnimationFrame(() => { citiesPending = false; renderCities(); });
}

function renderCities() {
  if (!focus.key || !focusCities.length) { citiesG.selectAll("g.city").remove(); return; }
  const ox = focus.end.cx - focus.local[0], oy = focus.end.cy - focus.local[1];
  const t = focusT;
  const budget = Math.min(260, Math.round(22 * Math.pow(t.k, 1.2))); // plus on zoome, plus il y a de noms
  const placed = [];
  const boxes = [];
  for (const c of focusCities) {
    if (placed.length >= budget) break;
    const x = t.k * (c.x + ox) + t.x, y = t.k * (c.y + oy) + t.y;
    if (x < -50 || x > width + 50 || y < -20 || y > height + 20) continue;
    const size = c.rank === 2 ? CITY_FONT + 2 : CITY_FONT;
    const w = c.name.length * size * 0.58;
    const box = [x - 4, y - size, x + 7 + w, y + 5];
    if (boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
    boxes.push(box);
    placed.push({ ...c, sx: x, sy: y, size });
  }

  citiesG.selectAll("g.city")
    .data(placed, (d) => d.id)
    .join(
      (enter) => {
        const g = enter.append("g").attr("class", (d) => "city" + (d.rank === 2 ? " capital" : ""));
        g.append("circle").attr("r", (d) => (d.rank === 2 ? 3.5 : d.rank === 1 ? 2.8 : 2.2));
        g.append("text").attr("x", 6).attr("y", 4).style("font-size", (d) => d.size + "px").text((d) => d.name);
        g.style("opacity", 0).transition().duration(250).style("opacity", 1);
        return g;
      },
      (update) => update,
      (exit) => exit.transition().duration(150).style("opacity", 0).remove()
    )
    .attr("transform", (d) => `translate(${d.sx},${d.sy})`);
}

// ===== Outils de peinture dans le focus =====
const paintHint = focusEl.querySelector(".paint-hint");
const brushCursor = focusFx.append("circle").attr("class", "brush-cursor").style("display", "none");
const paint = { tool: "move", size: 22, status: "visited", spaceDown: false, active: false, last: null, chunk: [] };

const HINTS = {
  move: "Glisse pour te déplacer · molette pour zoomer",
  paint: "Espace ou clic molette : se déplacer",
  erase: "Espace ou clic molette : se déplacer",
};

function setTool(tool) {
  paint.tool = tool;
  focusEl.classList.toggle("tool-paint", tool === "paint");
  focusEl.classList.toggle("tool-erase", tool === "erase");
  brushCursor.classed("erase", tool === "erase");
  if (tool === "move") brushCursor.style("display", "none");
  focusEl.querySelectorAll(".tool-seg button").forEach((b) => b.classList.toggle("active", b.dataset.tool === tool));
  paintHint.textContent = HINTS[tool];
}
function setBrushSize(size) {
  paint.size = size;
  brushCursor.attr("r", size);
  focusEl.querySelectorAll(".size-seg button").forEach((b) => b.classList.toggle("active", +b.dataset.size === size));
}
focusEl.querySelectorAll(".tool-seg button").forEach((b) => (b.onclick = () => setTool(b.dataset.tool)));
focusEl.querySelectorAll(".size-seg button").forEach((b) => (b.onclick = () => setBrushSize(+b.dataset.size)));
setTool("move");
setBrushSize(22);

// Écran -> [longitude, latitude]
function pointerToLngLat([px, py]) {
  const x = (px - focusT.x) / focusT.k - (focus.end.cx - focus.local[0]);
  const y = (py - focusT.y) / focusT.k - (focus.end.cy - focus.local[1]);
  return focus.proj.invert([x, y]);
}

// Un "coup de pinceau" : tous les hexagones dans le cercle du pinceau
function dabAt(point) {
  const ll = pointerToLngLat(point);
  if (!ll) return;
  const [lng, lat] = ll;
  const kmPerPx = (EARTH_KM * Math.cos((lat * Math.PI) / 180)) / (focus.proj.scale() * focusT.k);
  const radiusKm = paint.size * kmPerPx;
  const k = Math.min(40, Math.ceil(radiusKm / CELL_SPACING_KM));
  const center = h3.latLngToCell(lat, lng, PAINT_RES);
  const cells = cellsOf(focus.key, true);
  for (const c of h3.gridDisk(center, k)) {
    if (c !== center) {
      const [la, ln] = h3.cellToLatLng(c);
      if (d3.geoDistance([lng, lat], [ln, la]) * EARTH_KM > radiusKm) continue;
    }
    // On note seulement les hexagones qui changent : ce sont eux qu'on dessine pendant le geste
    const before = cells.get(c);
    if (paint.tool === "erase" ? before === undefined : before === paint.status) continue;
    paint.step?.prev.has(c) || paint.step?.prev.set(c, before);
    if (paint.tool === "erase") cells.delete(c); else cells.set(c, paint.status);
    paint.chunk.push(c);
  }
}

const canPaint = (e) =>
  focus.key && !focus.busy && focus.regions.length && paint.tool !== "move" && !paint.spaceDown &&
  !e.target.closest(".focus-card");

focusEl.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || !canPaint(e)) return;
  e.preventDefault();
  stopFocusMotion();
  paint.active = true;
  paint.step = { key: focus.key, prev: new Map() }; // pour pouvoir annuler ce coup de pinceau
  updateShadow();
  focusEl.setPointerCapture(e.pointerId);
  paint.last = d3.pointer(e, focusEl);
  dabAt(paint.last);
  schedulePaint(true);
});

focusEl.addEventListener("pointermove", (e) => {
  const p = d3.pointer(e, focusEl);
  const showCursor = paint.tool !== "move" && !paint.spaceDown && !focusEl.classList.contains("panning") && focus.key && !focus.busy && !e.target.closest(".focus-card");
  brushCursor.style("display", showCursor ? null : "none").attr("cx", p[0]).attr("cy", p[1]);
  if (!paint.active || !paint.last) return;
  // On remplit l'espace entre deux positions de la souris (pas de trous si on va vite)
  const [x0, y0] = paint.last;
  const dist = Math.hypot(p[0] - x0, p[1] - y0);
  const step = Math.max(2, paint.size * 0.4);
  for (let d = step; d < dist; d += step) dabAt([x0 + ((p[0] - x0) * d) / dist, y0 + ((p[1] - y0) * d) / dist]);
  dabAt(p);
  paint.last = p;
  schedulePaint(true);
});

function endStroke() {
  if (!paint.active) return;
  paint.active = false;
  pushHistory(paint.step);
  paint.step = null;
  updateShadow();
  refreshLived(focus.key);
  savePaint();
  schedulePaint(false);
}
focusEl.addEventListener("pointerup", endStroke);
focusEl.addEventListener("pointercancel", endStroke);
focusEl.addEventListener("pointerleave", () => brushCursor.style("display", "none"));

// Espace maintenu = déplacer temporairement
document.addEventListener("keydown", (e) => {
  if (e.code !== "Space" || !focus.key || e.target.closest("input")) return;
  e.preventDefault();
  if (!paint.spaceDown) {
    paint.spaceDown = true;
    focusEl.classList.add("space-pan");
    brushCursor.style("display", "none");
  }
});
document.addEventListener("keyup", (e) => {
  if (e.code !== "Space") return;
  paint.spaceDown = false;
  focusEl.classList.remove("space-pan");
});

// --- Rendu : les hexagones peints sont fusionnés en une forme par couleur, découpée au contour du pays
let paintPending = false, paintLive = false;
function schedulePaint(live) {
  paintLive = live;
  if (paintPending) return;
  paintPending = true;
  requestAnimationFrame(() => {
    paintPending = false;
    if (paintLive) renderPaintChunk();
    else renderPaint();
    updateProgress(!paintLive, paintLive);
  });
}

// Pendant un coup de pinceau : on ajoute juste un petit morceau (les hexagones de cette frame),
// au lieu de recalculer toute la peinture du pays. La forme complète est refaite à la fin du geste.
function renderPaintChunk() {
  if (!focus.key || !focus.proj || !paint.chunk.length) return;
  const d = d3.geoPath(focus.proj)(toMultiPolygon(h3.cellsToMultiPolygon(paint.chunk, true)));
  paint.chunk = [];
  fl.live.push({ color: paint.tool === "erase" ? theme.land : STATUSES[paint.status].color, path: new Path2D(d || "") }); // gomme = couleur des terres
  requestFocusDraw();
}

function toMultiPolygon(coords) {
  // H3 donne des contours dans le sens inverse de ce qu'attend d3 : on les retourne si besoin
  return {
    type: "MultiPolygon",
    coordinates: coords.map((poly) =>
      d3.geoArea({ type: "Polygon", coordinates: poly }) > 2 * Math.PI ? poly.map((ring) => ring.slice().reverse()) : poly
    ),
  };
}

function renderPaint() {
  if (!focus.key || !focus.proj) return;
  const cells = paintStore.get(focus.key);
  const geoPath = d3.geoPath(focus.proj);
  const layers = PAINT_STATUSES.map((status) => {
    const list = [];
    if (cells) for (const [c, s] of cells) if (s === status) list.push(c);
    return { status, d: list.length ? geoPath(toMultiPolygon(h3.cellsToMultiPolygon(list, true))) : null };
  });
  paint.chunk = [];
  fl.live = [];
  fl.paint = layers.filter((l) => l.d).map((l) => ({ color: STATUSES[l.status].color, path: new Path2D(l.d) }));
  requestFocusDraw();
}

// ===== Historique : annuler la dernière action (pinceau, gomme, ville coloriée) =====
// Chaque étape garde l'ancien état des hexagones qu'elle a changés : { key, prev: Map(hexagone -> statut | undefined) }
const undoStack = [];
const HISTORY_MAX = 60;
const undoBtn = focusEl.querySelector(".undo-btn");

function pushHistory(step) {
  if (!step || !step.prev.size) return;
  undoStack.push(step);
  if (undoStack.length > HISTORY_MAX) undoStack.shift();
  renderUndo();
}

function renderUndo() {
  undoBtn.disabled = !undoStack.some((h) => h.key === focus.key);
}

// Annule une étape (par défaut la dernière : celle du pays ouvert s'il y en a un)
function undo(step) {
  if (!step) {
    for (let i = undoStack.length - 1; i >= 0; i--) if (!focus.key || undoStack[i].key === focus.key) { step = undoStack[i]; break; }
  }
  const i = undoStack.indexOf(step);
  if (i < 0) return false;
  undoStack.splice(i, 1);
  const cells = cellsOf(step.key, true);
  for (const [c, before] of step.prev) before === undefined ? cells.delete(c) : cells.set(c, before);
  refreshLived(step.key);
  savePaint();
  if (step.key === focus.key) schedulePaint(false);
  else refreshCountryPct(step.key);
  renderUndo();
  return true;
}

undoBtn.addEventListener("click", () => undo());
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z" && !e.target.closest("input")) {
    e.preventDefault();
    if (paint.active) return;
    if (undo()) showToast("Action annulée");
  }
});

// Recalcule le % d'un pays (charge ses zones si besoin), hors focus
function refreshCountryPct(key) {
  const info = window.REGION_INDEX?.[key];
  const country = geo.hi?.features.find((f) => f.key === key);
  if (!info || !country) return Promise.resolve();
  return loadRegions(info.a3).then((topo) => {
    if (!countryGeo.has(key)) {
      const obj = topo.objects[Object.keys(topo.objects)[0]];
      buildCountryGeo(key, mainRegions(country.feature, topojson.feature(topo, obj).features));
    }
    setCountryPct(key, computePct(key));
  }).catch((err) => console.warn(err));
}

// ===== "J'ai été dans cette ville" : colorie un disque autour de la ville =====
const A3_TO_KEY = {};
for (const [key, v] of Object.entries(window.REGION_INDEX || {})) if (!(v.a3 in A3_TO_KEY)) A3_TO_KEY[v.a3] = key;

function paintAround(key, lng, lat, radiusKm, status) {
  const cells = cellsOf(key, true);
  const step = { key, prev: new Map() };
  const center = h3.latLngToCell(lat, lng, PAINT_RES);
  for (const c of h3.gridDisk(center, Math.ceil(radiusKm / CELL_SPACING_KM) + 1)) {
    const [la, ln] = h3.cellToLatLng(c);
    if (c !== center && d3.geoDistance([lng, lat], [ln, la]) * EARTH_KM > radiusKm) continue;
    const before = cells.get(c);
    if (before === status) continue;
    step.prev.set(c, before);
    cells.set(c, status);
  }
  pushHistory(step);
  refreshLived(key);
  savePaint();
  if (key === focus.key) schedulePaint(false);
  else refreshCountryPct(key);
  return step;
}

// ===== Petit message en bas de l'écran (avec bouton "Annuler" éventuel) =====
const toastEl = document.getElementById("toast");
let toastTimer = null;
function showToast(text, action) {
  toastEl.innerHTML = "";
  toastEl.append(text);
  if (action) {
    const b = document.createElement("button");
    b.textContent = action.label;
    b.onclick = () => { action.run(); toastEl.classList.remove("visible"); };
    toastEl.append(b);
  }
  toastEl.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("visible"), action ? 6000 : 2500);
}

// ===== Liste d'envies =====
function toggleWish(key) {
  updateCountry(key, () => { wishes.has(key) ? wishes.delete(key) : wishes.add(key); saveWishes(); });
  renderWish();
}
const wishBtn = focusEl.querySelector(".wish-btn");
function renderWish() {
  const on = wishes.has(focus.key);
  wishBtn.classList.toggle("active", on);
  wishBtn.textContent = on ? "★ Dans mes envies" : "☆ J'ai envie d'y aller";
}
wishBtn.addEventListener("click", () => { if (focus.key) toggleWish(focus.key); });

// ===== Recherche : pays et villes =====
const searchInput = document.getElementById("search");
const searchBox = document.getElementById("search-results");
const SEARCH_RADII = [10, 25, 50];
let searchRadius = 25;
let cityIndexPromise = null;
const norm = (t) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[-'’]/g, " ");

function loadCityIndex() {
  cityIndexPromise ??= new Promise((resolve, reject) => {
    if (window.CITY_INDEX) return resolve(window.CITY_INDEX);
    const sc = document.createElement("script");
    sc.src = `lib/cities-index.js?v=${DATA_VERSION}`;
    sc.onload = () => {
      for (const c of window.CITY_INDEX) c.push(norm(c[0]));
      resolve(window.CITY_INDEX);
    };
    sc.onerror = () => { cityIndexPromise = null; reject(new Error("index des villes introuvable")); };
    document.head.appendChild(sc);
  });
  return cityIndexPromise;
}

// Pays : une entrée par pays de la carte, avec son nom français
let countryIndex = null;
function getCountryIndex() {
  countryIndex ??= geo.hi.features.map((f) => ({ f, n: norm(f.name) }));
  return countryIndex;
}

const fmtPop = (p) => (p >= 1e6 ? (p / 1e6).toFixed(1).replace(".", ",") + " M" : Math.round(p / 1e3) + " k") + " hab.";
const countryName = (key) => geo.hi.features.find((f) => f.key === key)?.name ?? "";

// Score : commence par la recherche (mieux) > un mot commence par > contient
function matchScore(n, q) {
  if (n.startsWith(q)) return 0;
  if (n.includes(" " + q)) return 1;
  return n.includes(q) ? 2 : -1;
}

let searchSeq = 0;
async function runSearch() {
  const q = norm(searchInput.value.trim());
  const seq = ++searchSeq;
  if (!q) { searchBox.hidden = true; return; }
  const countries = getCountryIndex()
    .map((c) => ({ ...c, s: matchScore(c.n, q) })).filter((c) => c.s >= 0)
    .sort((a, b) => a.s - b.s || a.n.length - b.n.length).slice(0, 4);
  let cities = [];
  try {
    const index = await loadCityIndex();
    if (seq !== searchSeq) return;
    const found = [];
    for (const c of index) { // déjà triées par population
      const sc = matchScore(c[5], q);
      if (sc >= 0) found.push({ c, s: sc });
      if (found.length >= 200) break;
    }
    cities = found.sort((a, b) => a.s - b.s).slice(0, 7).map((x) => x.c);
  } catch (err) { console.warn(err); }
  renderSearch(countries, cities);
}

function renderSearch(countries, cities) {
  searchBox.innerHTML = "";
  if (!countries.length && !cities.length) {
    searchBox.innerHTML = `<div class="sr-empty">Aucun résultat</div>`;
    searchBox.hidden = false;
    return;
  }
  for (const { f } of countries) {
    const row = document.createElement("div");
    row.className = "sr-row";
    const pct = countryPct[f.key];
    row.innerHTML = `<button class="sr-main"><span class="sr-icon">🌍</span><span class="sr-name">${f.name}</span>` +
      `<span class="sr-sub">${pct > 0 ? formatPct(pct) + " visité" : "Pays"}</span></button>`;
    row.querySelector(".sr-main").onclick = () => { closeSearch(); openCountry(f); };
    const wish = document.createElement("button");
    wish.className = "sr-act" + (wishes.has(f.key) ? " active" : "");
    wish.title = "Envie d'y aller";
    wish.textContent = wishes.has(f.key) ? "★" : "☆";
    wish.onclick = () => { toggleWish(f.key); wish.textContent = wishes.has(f.key) ? "★" : "☆"; wish.classList.toggle("active", wishes.has(f.key)); };
    row.append(wish);
    searchBox.append(row);
  }
  for (const [name, a3, lon, lat, pop] of cities) {
    const key = A3_TO_KEY[a3];
    if (!key) continue;
    const row = document.createElement("div");
    row.className = "sr-row";
    row.innerHTML = `<button class="sr-main"><span class="sr-icon">•</span><span class="sr-name">${name}</span>` +
      `<span class="sr-sub">${countryName(key)} · ${fmtPop(pop)}</span></button>`;
    const f = geo.hi.features.find((x) => x.key === key);
    row.querySelector(".sr-main").onclick = () => { closeSearch(); if (f) openCountry(f); };
    for (const status of PAINT_STATUSES) {
      const b = document.createElement("button");
      b.className = "sr-act sr-paint";
      b.title = `${STATUSES[status].label} : colorie ${searchRadius} km autour de ${name}`;
      b.innerHTML = `<span class="swatch" style="background:${STATUSES[status].color}"></span>${status === "visited" ? "Visité" : "Habité"}`;
      b.onclick = () => {
        const step = paintAround(key, lon, lat, searchRadius, status);
        closeSearch();
        const n = step.prev.size;
        showToast(n ? `${name} : ${searchRadius} km colorié${status === "lived" ? " (j'y habite)" : ""}` : `${name} était déjà colorié`,
          n ? { label: "Annuler", run: () => undo(step) } : null);
      };
      row.append(b);
    }
    searchBox.append(row);
  }
  // Rayon utilisé pour colorier autour d'une ville
  if (cities.length) {
    const foot = document.createElement("div");
    foot.className = "sr-foot";
    foot.append("Rayon autour d'une ville :");
    for (const r of SEARCH_RADII) {
      const b = document.createElement("button");
      b.textContent = r + " km";
      b.className = r === searchRadius ? "active" : "";
      b.onclick = () => { searchRadius = r; runSearch(); searchInput.focus(); };
      foot.append(b);
    }
    searchBox.append(foot);
  }
  searchBox.hidden = false;
}

function closeSearch() {
  searchBox.hidden = true;
  searchInput.blur();
}

// Ouvre le focus d'un pays (même s'il n'est pas à l'écran : il "arrive" de sa position sur la carte)
function openCountry(f) {
  if (focus.key) { if (focus.key === f.key) return; forceCloseFocus(); }
  const [x, y] = projection(d3.geoCentroid(mainPart(f.feature)));
  const t = transform;
  openFocus(f, [t.x + x * t.k, t.y + y * t.k]);
}

let searchTimer = null;
searchInput.addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 120); });
searchInput.addEventListener("focus", () => { loadCityIndex().catch(() => {}); if (searchInput.value.trim()) runSearch(); });
searchInput.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { e.stopPropagation(); closeSearch(); }
  if (e.key === "Enter") searchBox.querySelector(".sr-main")?.click();
});
document.addEventListener("click", (e) => { if (!e.target.closest(".search-wrap")) searchBox.hidden = true; });
// "/" pour aller directement dans la recherche
document.addEventListener("keydown", (e) => {
  if (e.key === "/" && !e.target.closest("input")) { e.preventDefault(); searchInput.focus(); }
});

// ===== Contrôles =====
function zoomButton(factor) {
  stopInertia(); stopWheel();
  sel.transition().duration(450).ease(d3.easeCubicOut).call(zoom.scaleBy, factor);
}
document.getElementById("zoom-in").onclick = () => zoomButton(1.8);
document.getElementById("zoom-out").onclick = () => zoomButton(1 / 1.8);
document.getElementById("zoom-reset").onclick = () => resetView();
document.getElementById("reset-data").onclick = () => {
  if (!confirm("Effacer toutes les zones coloriées et ta liste d'envies ?")) return;
  const keys = new Set([...paintStore.keys(), ...Object.keys(regionStatus)]);
  for (const key of keys) {
    updateCountry(key, () => {
      delete regionStatus[key];
      delete countryPct[key];
      delete countryKm2[key];
      paintStore.delete(key);
      livedFlag.delete(key);
    });
  }
  for (const key of [...wishes]) updateCountry(key, () => wishes.delete(key));
  saveWishes();
  undoStack.length = 0;
  localStorage.removeItem(OLD_STATUS_KEY);
  saveRegions();
  savePaint();
};

let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    forceCloseFocus();
    layout();
  }, 150);
});

// Charge les zones des pays déjà détaillés pour calculer leur % (uniquement ceux-là)
function computeSavedPcts() {
  for (const key of new Set([...paintStore.keys(), ...Object.keys(regionStatus)])) {
    const info = window.REGION_INDEX?.[key];
    const country = geo.hi.features.find((f) => f.key === key);
    if (!info || !country) continue;
    loadRegions(info.a3).then((topo) => {
      const obj = topo.objects[Object.keys(topo.objects)[0]];
      const all = topojson.feature(topo, obj).features;
      migrateRegions(key, all);
      if (!countryGeo.has(key)) buildCountryGeo(key, mainRegions(country.feature, all));
      setCountryPct(key, computePct(key));
    }).catch((err) => console.warn(err));
  }
}

// ===== Thème clair / sombre =====
const themeBtn = document.getElementById("theme-toggle");

function applyTheme(name, save = false) {
  document.documentElement.dataset.theme = name;
  theme = THEMES[name];
  STATUSES.none.color = theme.land; // "pas visité" = couleur des terres
  colorAnims.clear();
  themeBtn.textContent = name === "dark" ? "☀  Thème clair" : "☾  Thème sombre";
  if (save) try { localStorage.setItem(THEME_KEY, name); } catch {}
  if (focus.key) {
    renderPaint();
    requestFocusDraw();
  }
  requestDraw();
}

themeBtn.addEventListener("click", () => applyTheme(themeName() === "dark" ? "light" : "dark", true));

// Menu "⋯" de l'en-tête
const menuBtn = document.getElementById("menu-btn");
const menuEl = document.getElementById("menu");
function setMenu(open) {
  menuEl.hidden = !open;
  menuBtn.setAttribute("aria-expanded", open);
}
menuBtn.addEventListener("click", (e) => { e.stopPropagation(); setMenu(menuEl.hidden); });
document.addEventListener("click", (e) => { if (!menuEl.hidden && !e.target.closest("#menu")) setMenu(false); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") setMenu(false); });
document.getElementById("reset-data").addEventListener("click", () => setMenu(false));
// Sans choix enregistré, on suit le réglage du système (et ses changements)
window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener?.("change", () => {
  if (!storedTheme()) applyTheme(systemTheme());
});
applyTheme(storedTheme() || systemTheme());

// ===== Chargement =====
try {
  for (const [level, data] of [["hi", window.WORLD_DATA], ["lo", window.WORLD_DATA_LO]]) {
    rawFeatures[level] = topojson.feature(data, data.objects.countries).features;
    rawBorders[level] = topojson.mesh(data, data.objects.countries);
  }
  document.getElementById("loading").remove();
  layout();
  requestAnimationFrame(() => canvas.classList.add("ready"));
  computeSavedPcts();
} catch (err) {
  document.getElementById("loading").textContent = "Impossible de charger la carte (fichiers lib/world-*.js manquants ?)";
  console.error(err);
}
renderStats();
