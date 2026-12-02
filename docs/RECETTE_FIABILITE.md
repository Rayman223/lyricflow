# Recette de fiabilité du 2 décembre 2026

Recette locale de l’[issue #2](https://github.com/Rayman223/lyricflow/issues/2) sur le commit `6f93213`. Les essais utilisent des comptes et des morceaux fictifs sur loopback.

## Contrôles automatisés

| Contrôle | Résultat |
| --- | --- |
| Compilation TypeScript et Vite | Réussie |
| Vitest | 194 tests réussis |
| Laravel sur SQLite puis sur MariaDB 11.8.9 | 159 tests et 1 218 assertions réussis sur chaque moteur |
| Playwright | 57 parcours ciblés réussis, et un scénario avec deux onglets et un second contexte navigateur |
| Scripts de déploiement | Contrôles de sauvegarde et de restauration réussis avec Docker simulé |
| Format et manifeste Composer | Prettier, Pint et validation Composer réussis |

Préparer une copie de travail isolée avec les dépendances verrouillées et une clé d’application générée pour la recette. Suivre la rubrique [Run locally](../README.md#run-locally), puis installer Chromium pour Playwright si nécessaire. Cette passe a utilisé PHP 8.4.28, Node.js 26.13.1, Playwright 1.64.1 et Chromium 156.0.8078.79 sous Debian 13. Le projet Playwright simule un Pixel 7. Le seul fichier SQLite utilisé par les parcours est `database/browser-tests.sqlite`.

```bash
npm test --prefix frontend
npm run build --prefix frontend
DB_CONNECTION=sqlite DB_DATABASE=:memory: DB_URL= php artisan test
npx --prefix frontend playwright install chromium
DB_URL= npm run test:e2e --prefix frontend -- accounts.spec.ts device.spec.ts navigation.spec.ts offline.spec.ts reader-expansion.spec.ts reader-scroll.spec.ts sync.spec.ts updates.spec.ts
sh tests/deployment_scripts_test.sh
```

Les commandes SQLite et Playwright vident `DB_URL` pour empêcher une URL héritée de remplacer la connexion de test. La seconde exécution de `php artisan test` utilisait un schéma MariaDB dédié et `DB_CONNECTION=mariadb`, `DB_SOCKET`, `DB_DATABASE`, `DB_USERNAME` et `DB_PASSWORD` réglés pour cette instance locale, ainsi que `DB_URL` vide. Pour utiliser un Chromium système avec Playwright, renseigner `use.launchOptions.executablePath` dans une configuration locale.

## PWA, stockage et synchronisation

- Le manifeste déclare une application autonome, un démarrage et un périmètre à `/`, et les icônes de 192 et 512 pixels. Le rechargement hors ligne retrouve les morceaux, le thème et l’éditeur. Les tests de mise à jour couvrent l’activation explicite, l’enregistrement du brouillon avant le rechargement, la reprise après une erreur de stockage et plusieurs onglets ouverts. Le test de récupération des données du compte vérifie l’absence d’URL `/api/` et `/auth/` dans Cache Storage.
- Avec deux onglets partageant un profil et un second contexte navigateur connecté au même compte, les deux instances partent d’une version synchronisée. Couper le réseau du premier contexte, modifier et enregistrer dans son premier onglet. Recharger le second onglet, vérifier cette version, puis y laisser un brouillon distinct. Sauvegarder une autre version dans le contexte resté en ligne. Après reconnexion et rechargement, **Compare lyrics** affiche les deux versions enregistrées et le brouillon. **Keep both as separate songs** conserve deux morceaux ainsi que le brouillon. Après nouvelle synchronisation et rechargement, les deux contextes comptent toujours deux morceaux.
- Les suites existantes confirment la reprise d’une opération dont la réponse s’est perdue, l’absence de recréation silencieuse après suppression et l’isolation des profils.

## Accessibilité et lisibilité

La création, la saisie, l’ouverture du prompteur, la pause, la lecture manuelle et le retour à la bibliothèque ont été parcourus au clavier. Le focus est visible sur les commandes actionnées. À 200 % de zoom natif sous Chromium, le prompteur reste en paysage avec une zone de 452 × 221 pixels CSS. Les commandes **Start** et **Read lyrics** sont atteignables et la page tient en largeur dans les deux thèmes. L’arbre d’accessibilité expose la région **Lyrics**, les commandes et la barre de progression nommée.

Dans une session X11 virtuelle, les traces de synthèse d’Orca ont confirmé les annonces du bouton **New song**, des champs **Title** et **Lyrics**, du brouillon sauvegardé, de la disponibilité hors ligne et de la région des paroles. Les fenêtres **+ Section**, **Share link** et de suppression laissent le focus atteindre l’arrière-plan. La fermeture de **Share link** et de la confirmation de suppression au clavier renvoie le focus au document. L’[issue #6](https://github.com/Rayman223/lyricflow/issues/6) décrit les parcours et les comportements attendus.

## Lecture longue

Créer un morceau de 300 lignes de texte fictif. La recette utilise la ligne ci-dessous répétée avec un numéro distinct. Régler **Speed** sur **Musical tempo** et **Movement** sur **Line by line**, avec 120 BPM, 4 temps par mesure, 1 mesure par ligne et un décompte à 0.

```js
Array.from({ length: 300 }, (_, i) =>
    `Ligne ${String(i + 1).padStart(3, '0')} — Le rythme avance, les voix respirent et la mesure suivante commence.`,
).join('\n')
```

Mesurer dix minutes en premier plan dans deux profils Chromium neufs. Pour le second essai, attendre que le service worker contrôle la page, couper le réseau, recharger depuis le cache et ouvrir le morceau. Le clic sur **Start** fixe l’origine. Un `MutationObserver` relève l’activation de chaque ligne dans `.lyrics-track`, attendue à `index × 2 000 ms` après le départ, avec l’index de la première ligne à zéro. Un `requestAnimationFrame` relève les intervalles successifs. Le compteur CDP `JSHeapUsedSize` est échantillonné au départ, environ une fois par seconde et en fin d’essai. La mémoire native du processus reste à mesurer sur les appareils.

| Réseau | Transitions | Écart maximal | Écart final | Intervalle d’animation p95 / max. | Intervalles > 50 ms | Tas JS départ / pic / fin |
| --- | --- | --- | --- | --- | --- | --- |
| En ligne | 299/299 | 27 ms | +8 ms | 16,7 / 33,3 ms | 0 | 7,3 / 50,2 / 16,0 Mio |
| Hors ligne | 299/299 | 27 ms | +7 ms | 16,7 / 33,3 ms | 0 | 11,0 / 46,7 / 13,9 Mio |

Les deux essais ont duré environ 600 secondes chacun et sont restés sous la cible indicative de 100 ms pour les transitions. Les mesures proviennent d’un Chromium sans fenêtre sur un poste x86-64, avec le profil Pixel 7 de Playwright.

## Restauration sur une instance isolée

Les migrations ont été appliquées dans un schéma source MariaDB jetable. Le dump compressé a été importé dans un second schéma vide avec un compte dédié à ce seul schéma. Les dumps triés des deux schémas contiennent les mêmes structures et les mêmes lignes sur les 14 tables migrées, dont `support_donations`. L’instance Laravel restaurée a démarré sur loopback avec un stockage de sessions distinct et l’envoi de courriels désactivé.

Deux connexions ont confirmé les rôles membre et administrateur. Le compte membre a retrouvé le morceau privé, le brouillon, le tempo et le thème. Un profil Chromium neuf a synchronisé la bibliothèque depuis cette instance et rouvert le brouillon. L’administrateur a retrouvé le signalement et l’événement de modération. La publication restaurée fournit sa deuxième révision et sa note. Une requête de synchronisation émise par l’administrateur pour le profil membre a été refusée.

Pour prolonger l’automatisation, ajouter au test des scripts un aller-retour sur une vraie instance MariaDB jetable, comparer les tables découvertes après migration et vérifier le résultat via une instance applicative restaurée. Le [guide d’auto-hébergement](AUTO_HEBERGEMENT.md#vérifier-une-restauration-isolée) décrit les contrôles à reproduire avec une archive sur la plateforme de déploiement.

## Essais physiques à consigner

| Essai | Matériel et résultat à relever |
| --- | --- |
| Installation, hors ligne et mise à jour PWA | Sur téléphone Android, iPhone et tablette, relever modèles, OS, navigateurs et versions du site. Installer la PWA via HTTPS, enregistrer un morceau et un brouillon fictifs, fermer puis rouvrir sans réseau. En laissant un second onglet ouvert, appliquer **Update now**, relancer la PWA et vérifier les données. |
| Clavier et lecteur d’écran | Refaire le parcours des fenêtres modales après correction. Relever les annonces, le focus et la lisibilité en paysage et avec zoom sur les appareils disponibles, avec VoiceOver ou TalkBack selon l’appareil. |
| Lecture longue | Rejouer la fixture en ligne et hors ligne sur les appareils ci-dessus. Relever la fluidité perçue, la mémoire et le retard maximal avec le modèle, le navigateur et la méthode de mesure. |
| Restauration déployée | Sur une instance Docker isolée, contrôler l’archive complète, l’image sauvegardée, le stockage et les vérifications applicatives ci-dessus. Relever la version du serveur et les résultats. |
