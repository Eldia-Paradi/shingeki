# Format de la review

## Niveaux

Chaque commentaire commence par un seul de ces niveaux :

| Niveau | Quand l'utiliser |
|---|---|
| 🔴 **Bloquant** | perte de données, secret ou donnée personnelle publiés, fonctionnalité cassée |
| 🟠 **Important** | bug réel dans un cas précis, comportement nouveau sans test |
| 🟡 **Mineur** | petit défaut sans conséquence immédiate, README en retard |
| 🔵 **Suggestion** | idée d'amélioration, à prendre ou à laisser |

En cas de doute entre deux niveaux, prendre le plus bas. Pas de commentaire de pure forme.

## Commentaire sur une ligne

    🟠 **Important** : ce qui ne va pas, en une phrase.

    **Effet :** le cas concret où ça pose problème.
    **Correction :** ce qu'il faut changer.

## Synthèse (un seul commentaire)

    ## Review : <✅ Prête à fusionner | ⚠️ À corriger avant de fusionner>

    🔴 0 · 🟠 0 · 🟡 0 · 🔵 0

    ### À traiter
    - 🟠 `fichier:ligne` : résumé

    ### Non vérifié
    - ce que la review n'a pas pu contrôler

« À corriger avant de fusionner » dès qu'il y a un 🔴 ou un 🟠. Une rubrique vide est retirée.
