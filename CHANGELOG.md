# Historique des versions

Toutes les évolutions notables de BEK'_ARCHITECT sont notées ici.
Format : [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/), numérotation [SemVer](https://semver.org/lang/fr/).

## [1.1.1] - 2026-12-17

### Corrigé
- Un texte déjà écrit peut de nouveau être modifié : avec l'outil Texte, cliquer dessus rouvre sa zone de saisie au lieu d'en créer une nouvelle par-dessus.

### Modifié
- Le numéro de version est toujours affiché : en bas à droite de la fenêtre et sur l'écran d'accueil.
- L'état des mises à jour est affiché à côté : « ✓ à jour », « ⬆ Mise à jour x.y.z disponible » (badge orange, cliquer pour télécharger) ou « vérification impossible » si le réseau bloque GitHub.

## [1.1.0] - 2026-12-17

### Corrigé
- Le texte recevait un contour clair qui le rendait illisible une fois validé.

### Ajouté
- Taille d'un texte modifiable après coup : avec l'outil Sélection, cliquez sur le texte puis utilisez le curseur « Taille » ou les boutons A− / A+ de la barre du bas. Double-clic pour modifier son contenu.
- Le curseur de taille, la couleur et l'option « Fond » affichent désormais les valeurs de l'élément sélectionné.
- Titre facultatif pour les versions : dans la liste des versions (F9), le crayon ✎ (ou un double-clic) permet d'ajouter un titre ou une note, par exemple « Version 2 - Chambre bien faite ». Le numéro de version ne change jamais, même si une autre version est supprimée. F5 enregistre toujours sans rien demander.

## [1.0.0] - 2026-12-17

Première version.

### Ajouté
- Ouverture des plans PDF (toutes tailles, jusqu'au A0), zoom à la molette, déplacement à la main, rendu net même en zoom très fort.
- Outils d'annotation : trait libre, surligneur (opacité réglable, trait droit avec Maj), flèche, texte (avec fond blanc optionnel), gomme, sélection pour déplacer, recolorer ou supprimer.
- Lissage des traits à main levée, réglable de 0 à 100 % : le tremblement de la souris disparaît sans déformer le dessin, et les formes fermées (ronds, entourages) sont refermées proprement.
- Calques : création, renommage, couleur d'étiquette, verrouillage, réordonnancement par glisser-déposer, duplication, affichage seul (Alt+clic). Touches 1 à 9 pour afficher ou masquer, Ctrl+1 à 9 pour choisir le calque actif.
- Panneau des calques déplaçable, et détachable dans une fenêtre séparée pour un 2e écran. Cette fenêtre peut être rendue invisible dans le partage d'écran (Teams, Zoom, Meet…).
- Versions : F5 enregistre une version horodatée, F9 permet de les parcourir avec aperçu immédiat et de les restaurer (annulable avec Ctrl+Z).
- Enregistrement automatique dans un fichier `plan.pdf.bek.json` à côté du PDF (le PDF d'origine n'est jamais modifié).
- Export d'un PDF annoté : chaque calque visible devient un calque PDF dans Acrobat, Bluebeam, Foxit…
- Mode projection (Tab) qui masque toute l'interface, plein écran (F11).
- Entrée « Projeter dans BEK'_ARCHITECT » dans le clic droit de l'Explorateur Windows, sans droits administrateur.
- Application portable : rien à installer, données conservées dans le dossier `data` à côté de l'application.
- Vérification des mises à jour au démarrage : un badge signale une nouvelle version. Si le réseau bloque l'accès à GitHub, l'application l'indique simplement (« vérification impossible ») et continue de fonctionner normalement.
