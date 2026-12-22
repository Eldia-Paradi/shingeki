// Couverture de app.js uniquement (lib/ contient des bibliothèques et des données générées).
export default {
  name: "Couverture de la carte",
  outputDir: "coverage",
  reports: ["v8", "console-details"],
  entryFilter: (entree) => entree.url.split("?")[0].endsWith("/app.js"),
};
