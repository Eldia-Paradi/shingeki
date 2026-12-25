# Shingeki (進撃) : carte des voyages

Carte du monde interactive : on peint les zones visitées, on note les pays où l'on veut aller.

- Clic sur un pays : il s'agrandit, on y peint les zones visitées ou habitées, et son pourcentage se calcule.
- Recherche d'un pays ou d'une ville (touche `/`), pour colorier 10, 25 ou 50 km autour d'une ville.
- Liste d'envies, annulation avec Ctrl+Z, thème clair ou sombre.

## Lancer en local

```
python -m http.server 8000
```

Puis ouvrir http://localhost:8000.

## Données

Ce dépôt ne contient aucune donnée personnelle. Les zones peintes et la liste d'envies sont enregistrées
dans le `localStorage` du navigateur, sous les clés `map-visitor:*`. Elles sont liées à l'adresse exacte
`http://localhost:8000` : avec un autre port ou un autre navigateur, la carte apparaît vide.

Ces clés gardent l'ancien nom du projet exprès : les renommer ferait disparaître les données déjà enregistrées.

Les exports ou sauvegardes de données vont dans `data/`, un dossier ignoré par Git.

## Organisation du code

| Fichier | Rôle |
|---|---|
| `index.html`, `style.css`, `app.js` | la page, son style et toute la logique de la carte |
| `lib/` | bibliothèques (d3, topojson, h3) et données géographiques générées |
| `scripts/` | génération des données de `lib/` (chaque fichier explique son usage) |
| `test/` | tests de la vraie carte dans Chrome |

## Tests

`npm install` une seule fois, puis `npm test`. Il faut Node.js 24 et Google Chrome. Les tests utilisent un profil
vide : ils ne touchent jamais à tes voyages. Le détail de la couverture est dans `coverage/index.html`.

## Travailler sur le projet

Branches, PR et review : voir les [règles de travail](https://github.com/Eldia-Paradi/paradi/blob/main/CONTRIBUTING.md), communes à tous les sites.

## Crédits

Natural Earth, GeoNames (CC BY 4.0).

## Où ce site est utilisé

Il est intégré comme submodule dans [paradi](https://github.com/Eldia-Paradi/paradi), qui reprend chaque heure la dernière version de `main`.
