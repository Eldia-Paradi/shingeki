# Format de la review

## Tags

Chaque commentaire commence par un seul de ces tags, à recopier tel quel :

| Tag | Code à recopier | Quand l'utiliser |
|---|---|---|
| ![Bloquant](https://img.shields.io/badge/Bloquant-d73a4a) | `![Bloquant](https://img.shields.io/badge/Bloquant-d73a4a)` | perte de données, secret ou donnée personnelle publiés, fonctionnalité cassée |
| ![Important](https://img.shields.io/badge/Important-e36209) | `![Important](https://img.shields.io/badge/Important-e36209)` | bug réel dans un cas précis, comportement nouveau sans test |
| ![Mineur](https://img.shields.io/badge/Mineur-d4a72c) | `![Mineur](https://img.shields.io/badge/Mineur-d4a72c)` | petit défaut sans conséquence immédiate, README en retard |
| ![Suggestion](https://img.shields.io/badge/Suggestion-0969da) | `![Suggestion](https://img.shields.io/badge/Suggestion-0969da)` | idée d'amélioration, à prendre ou à laisser |

En cas de doute entre deux tags, prendre le plus bas. Pas de commentaire de pure forme.

## Commentaire sur une ligne

    ![Important](https://img.shields.io/badge/Important-e36209) Ce qui ne va pas, en une phrase.

    **Effet :** le cas concret où ça pose problème.
    **Correction :** ce qu'il faut changer.

## Synthèse (un seul commentaire)

Les quatre lignes de tags sont toujours présentes, même à 0.

    ## Review : <✅ Prête à fusionner | ⚠️ À corriger avant de fusionner>

    ![Bloquant](https://img.shields.io/badge/Bloquant-d73a4a) 0 commentaire

    ![Important](https://img.shields.io/badge/Important-e36209) 0 commentaire

    ![Mineur](https://img.shields.io/badge/Mineur-d4a72c) 0 commentaire

    ![Suggestion](https://img.shields.io/badge/Suggestion-0969da) 0 commentaire

    ### À traiter
    - **Important**, `fichier:ligne` : résumé

    ### Non vérifié
    - ce que la review n'a pas pu contrôler

« À corriger avant de fusionner » dès qu'il y a un Bloquant ou un Important. Les rubriques « À traiter » et « Non vérifié » sont retirées si elles sont vides.
