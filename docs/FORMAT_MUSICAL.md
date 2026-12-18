# Format musical — version 1

Contrat utilisé par l’éditeur et le moteur, indépendant de la largeur d’écran. Les morceaux locaux portent `formatVersion: 1`. L’extension `beats` et les blocs `line` conservent cette version : les structures persistantes et le contenu JSON restent identiques, sans migration SQL ni IndexedDB. Les lectures privées passent par le parseur, qui refuse les codes inconnus. Pour les liens publics, le lecteur annonce la capacité `line-timing` dans l’en-tête `X-LyricFlow-Capabilities` ; le serveur refuse avec HTTP 409 (`client_update_required`, sans contenu musical) les morceaux utilisant `beats` sur une ligne ou un bloc `line` si cette capacité manque. Les morceaux en ancienne syntaxe restent accessibles sans cet en-tête. La capacité ne change aucune permission et la visibilité publique est vérifiée avant ce contrôle. Toute évolution incompatible devra conserver un lecteur du format précédent ou fournir sa migration, sans réinterprétation silencieuse des paroles.

Une ligne écrite correspond à une étape musicale. Les retours visuels sur téléphone ne la divisent pas. Les lignes vides et les titres de section ne prennent aucun temps. Une attente doit être explicite.

```text
[section=Verse]
A line at the song tempo
[line bars=1.5] A longer line
[line tempo=80 bars=2] Two bars at 80 BPM
[line tempo=80%] A line following the song BPM

[tempo=90]
A passage at a fixed tempo
Another line in this passage
[/tempo]

[tempo=80%]
A passage relative to the song BPM
[/tempo]

[line beats=6] Six beats regardless of beats per bar

[line tempo=80% beats=4]
Each line lasts four beats
At 80% of the song BPM
[line bars=2] Two bars instead of four beats
[/line]

[pause beats=8]
[pause bars=4]
[pause seconds=5]
```

- Codes sensibles à la casse, mots-clés anglais, décimales avec un point. Ils commencent en début de ligne, après d’éventuels espaces.
- Les codes de section, bloc et pause occupent leur propre ligne. Un code `[line …]` suivi de paroles concerne cette ligne ; seul sur sa ligne, il ouvre un bloc fermé par `[/line]`.
- Priorité : réglage de ligne, puis bloc, puis morceau. La durée du bloc s’applique à chaque ligne de paroles, pas au passage entier. Une durée locale remplace entièrement celle du bloc, quelle que soit son unité ; un tempo local seul conserve la durée héritée. Les pauses héritent uniquement du tempo et gardent leur propre durée. Aucun bloc `line` ou `tempo` ne peut en contenir un autre ; la fermeture doit correspondre au type ouvert et rétablit les réglages du morceau.
- Un pourcentage se réfère toujours au BPM du morceau. Un BPM absolu reste fixe lorsque celui-ci change.
- `tempo`, `bars` et `beats` sont les seuls paramètres de ligne et de bloc `line`. `bars` et `beats` sont mutuellement exclusifs. Chacun apparaît au plus une fois, dans n’importe quel ordre ; au moins un est requis.
- Échappement : `\[` en début de ligne affiche un `[` littéral. `\\` affiche un antislash ; `\]` affiche `]`. Aucune interprétation HTML.
- Les erreurs indiquent leur ligne source. Elles empêchent la lecture, mais pas l’enregistrement du brouillon.

## Bornes techniques

| Champ | Valeurs acceptées |
| --- | --- |
| BPM du morceau | 1 à 1000 |
| Temps par mesure | Entier de 1 à 32 |
| Mesures par ligne, par code ou par défaut | 0.01 à 1000 |
| Tempo dans un code | 0.01 à 1000 BPM, ou 0.01 à 1000 % |
| Temps par ligne ou par bloc `line` (`beats`) | 0.01 à 1000 |
| Pause en temps ou mesures | 0.01 à 1000 |
| Pause en secondes | 0.01 à 86400 |
| Vitesse visuelle | 1 à 1000 pixels CSS/seconde |
| Décompte | Entier de 0 à 32 temps ; 0 le désactive |
| Taille de texte | 18 à 80 pixels CSS |
| Titre / artiste | 200 caractères chacun |
| Paroles et codes | 100 000 caractères |

Une durée musicale vaut `mesures × tempsParMesure × 60 / BPMEffectif`. Une durée explicite en temps vaut `beats × 60 / BPMEffectif`, indépendamment du nombre de temps par mesure. Les mesures et temps fractionnaires sont pris en charge.

## Lecture et changements en cours de route

L’horloge utilise `performance.now()`. Le moteur conserve des temps musicaux restants, ou des secondes pour une pause absolue, ou des pixels pour un déplacement visuel. Un changement de BPM consomme d’abord le temps écoulé à l’ancien BPM, puis applique le nouveau rythme uniquement au temps restant. Les pauses en secondes restent inchangées.

En mode pixels/seconde, les distances sont mesurées entre les débuts des lignes logiques dans la mise en page réelle. Les sections intermédiaires font partie de la distance ; elles n’ajoutent aucune attente musicale. Les codes de tempo servent uniquement aux pauses musicales. Une pause arrête le mouvement, puis celui-ci reprend à la vitesse visuelle choisie.

Le décompte suit le BPM effectif du premier passage, y compris si un code absolu ou relatif s’applique dès le début. L’initialisation sonore ne bloque jamais le décompte visuel ni le lancement du lecteur.

Le recalage tactile recommence la ligne entière avec son contexte de bloc déjà calculé. Il conserve l’état en marche ou en pause. Un passage en arrière-plan met le lecteur en pause ; le retour requiert une reprise manuelle, sans rattrapage. La rotation, la taille du texte et le changement de ligne active déclenchent une nouvelle mesure sans diviser les paroles ni réinitialiser le temps musical. En défilement continu, une pause conserve la position de la prochaine ligne de paroles afin de reprendre sans saut au-delà des marqueurs de pause ou de section.

## Conversion des paroles synchronisées

Le champ d’import envoie un identifiant vidéo et le drapeau `deferTempo` à `POST /api/import/youtube-music` avec la protection CSRF habituelle. Cette route fonctionne aussi en mode invité et limite les recherches à douze par minute. Le serveur interroge YouTube oEmbed, puis LRCLIB par titre et artiste. Il renvoie jusqu’à dix versions synchronisées dont le titre et l’artiste correspondent après normalisation. Les paramètres de partage sont retirés. Aucune réponse de recherche n’est conservée dans le cache PWA.

L’éditeur lit les repères LRC à la milliseconde, applique le décalage global éventuel et regroupe les voix simultanées. La comparaison affiche le premier repère chanté avant arrondi, le nombre de lignes et les silences explicites. Le choix **Line timing** s’applique à la génération des codes et au recalcul sur demande.

- **Whole beats** (par défaut) arrondit chaque repère, fin du morceau comprise, au temps le plus proche depuis le début de l’enregistrement. La différence entre deux positions arrondies donne le nombre entier de temps de la ligne ou de la pause. L’écart par rapport à chaque repère reste inférieur ou égal à un demi-temps, soit environ 259 ms à 116 BPM, sans cumul. Les silences arrondis à zéro sont omis. Si une ligne chantée n’a plus de durée, l’éditeur bloque la confirmation et propose le mode exact lorsque celui-ci est utilisable.
- **Exact timestamps** conserve le calage LRCLIB avec des pauses en secondes et des durées de ligne en temps, arrondies à six décimales. Chaque intervalle en secondes est multiplié par le BPM de référence et divisé par 60. Le lecteur respecte les fractions même si le décompte affiche des entiers.

Dans les deux modes, chaque ligne chantée reçoit `[line beats=…]`. Au-delà de 1 000 temps, une ou plusieurs pauses complètent la durée. Les crochets et les antislashs du texte sont échappés. Les durées incompatibles et les paroles trop longues bloquent l’application de la version.

Pour les versions synchronisées, le serveur recherche le titre et l’artiste sur Deezer. Il exige un titre et un artiste identiques à la casse près. Si le titre ne précise pas déjà une version « Live », les deux noms d’album doivent s’accorder sur la présence du mot « Live ». Cette vérification précède la comparaison des durées pour éviter de choisir un concert uniquement parce qu’il dure une seconde de plus ou de moins.

Parmi les enregistrements à une seconde près, le serveur privilégie le même album et ne retient qu’un code ISRC unique par version. Sans candidat à une seconde près, il accepte un écart maximal de deux secondes pour un seul ISRC si l’album correspond ou si au moins deux albums Deezer distincts confirment ce code. La durée LRCLIB reste celle utilisée pour le défilement. Une seule requête groupée transmet les codes distincts à ReccoBeats. Les paroles restent exclues de ces requêtes.

Avec `deferTempo`, le serveur renvoie les paroles et un jeton chiffré valable 30 minutes. Le jeton contient le titre, l’artiste, les albums et les durées, sans les paroles. Le client le transmet à `POST /api/import/tempo` pour compléter les suggestions en arrière-plan. Les indices d’origine restent associés aux versions même si le navigateur écarte un LRC invalide. Les anciens clients conservent la réponse groupée.

Pour chaque ISRC, le serveur compare les valeurs de 1 à 1 000 BPM avant arrondi. Si l’écart entre les extrêmes ne dépasse pas 1 BPM, il arrondit la médiane à l’entier le plus proche. En cas d’échec ou d’ambiguïté, l’import reste possible à 120 BPM par défaut. Une correction manuelle, y compris un BPM décimal, a priorité pour cette version. Le mode, le décalage et les pauses choisies restent propres à chaque version pendant la comparaison.

Pour une ligne d’au moins 16 temps sans marqueur de silence suivant, l’éditeur propose de garder quatre temps chantés puis d’insérer une pause sur la durée restante. Chaque proposition est facultative. Le recalage de l’introduction par pas de 50 ou 500 ms modifie uniquement la première pause, en secondes. Le lecteur ignore les sections pour identifier la première étape et convertit une attente en mesures au tempo applicable. Il peut créer ou supprimer cette pause et respecte la durée minimale de 10 ms. Le lecteur conserve la phase du métronome pendant le recalage. Un changement de BPM ultérieur conserve les pauses absolues.

Les nouveaux imports enregistrent le LRC choisi, sa durée, le BPM et le mode de départ dans `importSource`, champ facultatif du morceau et du brouillon privés. La migration IndexedDB 10 et la migration serveur du format JSON conservent les anciennes données sans réécriture. La publication exclut ce champ. L’éditeur permet de régénérer les codes hors ligne ou de restaurer les horodatages exacts au BPM d’import après confirmation. Les modifications manuelles sont remplacées lors de cette action.
