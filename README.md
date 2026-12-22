# Shingeki (進撃) : carte des voyages

Carte du monde interactive : on peint les zones visitées, on note les pays où l'on veut aller.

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

## Crédits

Natural Earth, GeoNames (CC BY 4.0).

## Où ce site est utilisé

Il est intégré comme submodule dans [paradi](https://github.com/SCHELL-dev/paradi), qui reprend chaque heure la dernière version de `main`.
