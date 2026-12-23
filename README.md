# Laubja

Tableau de bord d'un achat de maison en Ardèche. PWA sans serveur, sans compte et sans coût.

## Mise en ligne

1. Créer un dépôt public et y envoyer tout ce dossier sur la branche `main`.
2. Dans Settings > Pages, choisir la source « GitHub Actions ».
3. Dans l'onglet Actions, relancer « Déploiement et données » si le premier essai a précédé l'étape 2.

Le premier déploiement récupère les données. Ensuite, elles se mettent à jour le 10 de chaque mois, ou à la demande avec « Run workflow ».

Le fichier `mon-dossier-laubja.json` contient des données personnelles : l'importer dans l'appli, ne jamais l'envoyer dans le dépôt.

## Données

- Taux des crédits et OAT 10 ans : Banque Centrale Européenne
- Prix : DVF géolocalisées (DGFiP, Etalab), publiées en avril et octobre
- Communes : geo.api.gouv.fr
- Risques : Géorisques

À la main, dans `data/taux.json` : le taux d'usure chaque trimestre (`usure`) et, si besoin, le repère sur 25 ans (`reference25`).

## Relais facultatif

`relais/worker.js` lit la page d'une agence à partir de son lien. Le coller dans un Worker Cloudflare gratuit, définir `CLE` et `ORIGINE`, puis saisir l'adresse et la clé dans l'écran Maisons.
