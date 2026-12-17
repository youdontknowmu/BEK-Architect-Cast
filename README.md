# BEK'_ARCHITECT

**Projeter et annoter des plans PDF en réunion**, avec des calques et un historique des versions.

Conçu pour les réunions de chantier et de conception : on projette le plan (en visio ou sur grand écran), on annote en direct, on range les annotations par calques (étage, lot, thème…) et on garde une trace de chaque étape.

![Aperçu](docs/apercu.png)

## Télécharger

👉 **[Dernière version](https://github.com/youdontknowmu/BEK-Architect-Cast/releases/latest)** : fichier `BEK_ARCHITECT-x.y.z-portable-win64.zip`

1. Dézippez le dossier où vous voulez (Documents, clé USB…).
2. Lancez `BEK_ARCHITECT.exe`. **Aucune installation, aucun droit administrateur.**
3. Au premier lancement, Windows peut afficher « Windows a protégé votre ordinateur » (l'application n'est pas signée) : cliquez sur **Informations complémentaires**, puis **Exécuter quand même**.

Pour mettre à jour : téléchargez la nouvelle version et remplacez l'ancien dossier. Pensez à garder le dossier `data` si vous voulez conserver vos réglages. Les annotations, elles, sont à côté des PDF et ne sont pas touchées.

## Fonctions

| | |
|---|---|
| ✏️ **Trait libre** | avec **lissage** réglable : les ronds restent ronds, sans les tremblements de la souris |
| 🖍️ **Surligneur** | opacité réglable, Maj pour un trait bien droit |
| ↗️ **Flèche** | Maj pour l'aligner tous les 15° |
| 🔤 **Texte** | avec ou sans fond blanc, double-clic pour modifier |
| 🧽 **Gomme** | efface les annotations touchées |
| 🗂️ **Calques** | afficher, masquer, verrouiller, renommer, réordonner ; touches 1 à 9 |
| 🖥️ **Deux écrans** | la fenêtre des calques se détache et peut être **invisible dans Teams / Zoom** |
| 🕒 **Versions** | **F5** enregistre une version horodatée, **F9** pour les parcourir et les restaurer |
| 💾 **Enregistrement automatique** | dans `monplan.pdf.bek.json`, à côté du PDF |
| 📄 **Export PDF** | les calques visibles deviennent des calques PDF (Acrobat, Bluebeam…) |
| 🖱️ **Clic droit Windows** | « Projeter dans BEK'_ARCHITECT » sur n'importe quel PDF |
| 🔔 **Mises à jour** | un badge prévient quand une nouvelle version sort ; si le réseau bloque, l'application le signale sans planter |

## Raccourcis clavier

| Touche | Action |
|---|---|
| `V` / `H` | Sélection / Main (aussi : Espace maintenu, clic molette, clic droit) |
| `P` `S` `A` `T` `E` | Trait libre, Surligneur, Flèche, Texte, Gomme |
| Molette | Zoom — `F` : ajuster à la fenêtre |
| `1` … `9` | Afficher / masquer le calque n° |
| `Ctrl` + `1` … `9` | Choisir le calque actif |
| `Alt` + `1` … `9` | Afficher ce calque seul |
| `F5` | Enregistrer une version |
| `F9` | Parcourir les versions (↑ ↓, Entrée pour restaurer, Échap pour revenir) |
| `Ctrl+Z` / `Ctrl+Y` | Annuler / Rétablir |
| `Suppr` | Supprimer la sélection |
| `Tab` | Mode projection (masque l'interface) |
| `F11` | Plein écran |
| `L` | Panneau des calques |
| `Page préc.` / `Page suiv.` | Changer de page |

## Menu clic droit de Windows

Dans l'application : **Réglages** (roue dentée) → **Ajouter au menu clic droit**.
Sous Windows 11, l'entrée apparaît dans **Afficher plus d'options** (ou Maj + clic droit).
Si vous déplacez le dossier de l'application, relancez-la une fois : le menu se met à jour tout seul.

## Où sont mes annotations ?

- Dans un fichier `monplan.pdf.bek.json` **à côté du PDF** : calques, annotations et toutes les versions F5.
- Si le dossier du PDF est en lecture seule, une copie est enregistrée dans le dossier `data` de l'application.
- Pour transmettre un plan annoté à quelqu'un : **Exporter** (Ctrl+E) crée un PDF classique, lisible partout.

## Pour les développeurs

Application [Electron](https://www.electronjs.org/), lecture des PDF avec [pdf.js](https://mozilla.github.io/pdf.js/), export avec [pdf-lib](https://pdf-lib.js.org/).

```bash
npm install
npm start        # lance l'application
npm run dist     # construit dist/BEK_ARCHITECT-<version>-portable-win64.zip (fonctionne aussi sous Linux)
```

| Fichier | Rôle |
|---|---|
| `main.js` | fenêtres, fichiers, fenêtre de calques flottante, menu clic droit (registre utilisateur), vérification des mises à jour |
| `preload.js` | passerelle sécurisée entre l'application et l'interface |
| `renderer/app.js` | visionneuse PDF, outils, calques, versions |
| `renderer/smoothing.js` | lissage des traits à main levée |
| `renderer/export.js` | export du PDF annoté (calques PDF) |
| `renderer/layers-ui.js` | liste des calques (panneau et fenêtre détachée) |
| `scripts/build-win.mjs` | fabrication du zip portable Windows |

### Publier une nouvelle version

1. Changer le numéro dans `package.json` (`"version"`).
2. Décrire les changements dans `CHANGELOG.md`.
3. Créer l'étiquette correspondante, par exemple `v1.1.0`, et la pousser : la construction et la publication du zip se font automatiquement (onglet *Actions*). Les applications déjà installées verront alors le badge « Mise à jour disponible ».
