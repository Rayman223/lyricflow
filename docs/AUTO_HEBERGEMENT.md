# Auto-héberger LyricFlow

## Installer le conteneur

Prévoir Docker et un proxy inverse qui termine HTTPS. Par défaut, l’application fonctionne sans base de données et conserve les morceaux sur l’appareil où ils sont saisis.

Pour une instance tierce accessible à d’autres utilisateurs, choisir un nom et des icônes propres avant de construire l’image. Mettre à jour le titre dans `frontend/index.html`, le manifeste dans `frontend/vite.config.ts`, les icônes dans `frontend/public/` et les libellés de marque dans `frontend/src/App.vue` et `frontend/src/i18n/en.ts`. Régler aussi `APP_NAME` et `MAIL_FROM_NAME` sur l’identité de l’instance.

Depuis la racine du dépôt, préparer la configuration et générer une clé dédiée. Conserver la même `APP_KEY` lors des mises à jour et des restaurations.

```bash
umask 077
cp deploy/production.env.example .env.production
docker build --target production -t lyricflow-local .
docker run --rm --entrypoint php lyricflow-local artisan key:generate --show
```

Reporter la clé dans `.env.production` et régler `APP_URL` sur l’URL HTTPS de l’instance. Pour que le fichier soit lisible par le conteneur, lui donner le groupe de `www-data` (GID 33 avec l’image Debian et Docker sans remappage des utilisateurs) et le mode `0640`. Garder ce fichier privé.

```bash
docker volume create lyricflow-storage
docker run -d --name lyricflow --restart unless-stopped \
    -p 127.0.0.1:8080:8080 \
    --mount "type=bind,src=$PWD/.env.production,dst=/app/.env,readonly" \
    --mount type=volume,src=lyricflow-storage,dst=/app/storage \
    lyricflow-local
```

Configurer le proxy inverse pour se connecter à `127.0.0.1:8080` et transmettre le nom d’hôte, le protocole HTTPS et l’adresse IP du visiteur. Laravel utilise cette adresse pour les limites de requêtes. Régler `TRUSTED_PROXIES` sur l’adresse du proxy telle que le conteneur la voit. Pour un Nginx directement exposé à Internet, écraser les en-têtes reçus du client avec les valeurs connues du proxy.

```nginx
proxy_pass http://127.0.0.1:8080;
proxy_set_header Host $host;
proxy_set_header X-Forwarded-Host $host;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_set_header X-Forwarded-For $remote_addr;
```

Vérifier que `/up` renvoie HTTP 200 via HTTPS et que la PWA s’ouvre.

## Importer des paroles synchronisées

Le serveur doit pouvoir joindre `www.youtube.com` et `lrclib.net` en HTTPS pour importer un morceau à partir d’un lien YouTube Music. Le préremplissage facultatif du BPM utilise également `api.deezer.com` et `api.reccobeats.com`. Aucune clé supplémentaire n’est requise. Si le tempo est indisponible, le champ propose 120 BPM, modifiable avant l’import. Le mode **Exact timestamps** conserve le calage initial des paroles. Voir le [format de conversion](FORMAT_MUSICAL.md#conversion-des-paroles-synchronisées).

## Activer les comptes

1. Créer une base MariaDB et un utilisateur dédiés. Renseigner les paramètres `DB_*` dans `.env.production`. L’adresse doit être joignable depuis le conteneur. Si MariaDB est un autre conteneur, joindre les deux services au même réseau Docker et utiliser le nom du service comme `DB_HOST`.
2. Régler `LYRICFLOW_ACCOUNTS_ENABLED=true`. Pour l’inscription et la récupération par e-mail, régler aussi `LYRICFLOW_EMAIL_ENABLED=true`, `MAIL_MAILER=smtp`, `MAIL_HOST`, `MAIL_PORT`, `MAIL_USERNAME`, `MAIL_PASSWORD` et `MAIL_FROM_ADDRESS`. Pour Google, configurer un client OAuth et enregistrer la même URI HTTPS se terminant par `/auth/google/callback` dans Google et `GOOGLE_REDIRECT_URI`, puis fournir `GOOGLE_CLIENT_ID` et `GOOGLE_CLIENT_SECRET`.
3. Avant d’ouvrir le trafic avec cette configuration, appliquer les migrations avec l’image candidate et ses accès à la base. Lors d’une mise à jour, sauvegarder la base, le stockage persistant et la configuration privée avant de migrer.

   ```bash
   docker run --rm --entrypoint php \
       --mount "type=bind,src=$PWD/.env.production,dst=/app/.env,readonly" \
       lyricflow-local artisan migrate --force
   ```

   Avec une base sur un réseau Docker partagé, passer le même `--network` aux commandes de migration et de lancement. Redémarrer le conteneur après toute modification de sa configuration. Vérifier l’inscription et la sauvegarde privée d’un morceau de test.

4. Pour nommer le premier administrateur, utiliser un compte actif et vérifié puis exécuter `docker exec lyricflow php artisan lyricflow:admin admin@example.invalid --confirm` en remplaçant l’adresse d’exemple.

## Activer les dons volontaires

Suivre le [guide Stripe](SUPPORT.md) pour créer un lien de don, configurer le webhook et activer le rapprochement planifié. Les dons restent facultatifs.

## Vérifier une restauration isolée

Préparer une archive de test avec des comptes et morceaux fictifs. Conserver ensemble le dump MariaDB, le stockage persistant, la configuration privée contenant la clé d’application et l’identifiant de l’image correspondante. Vérifier les sommes d’intégrité avant l’import. Une sauvegarde de la base serveur couvre les données synchronisées. Les bibliothèques invitées et les modifications locales en attente restent sur les appareils.

Le script `deploy/backup.sh` attend un conteneur `lyricflow` et un répertoire contenant `config/production.env` et `data/storage`. Avec le volume nommé présenté dans ce guide, constituer l’archive à partir du volume et du fichier `.env.production`.

Créer un schéma vide `lyricflow_restore_recette` et un compte MariaDB limité à ce schéma. Pour une archive produite par `deploy/backup.sh`, exécuter `sh deploy/restore-check.sh ARCHIVE CONTENEUR_MARIADB COMPTE_RECETTE lyricflow_restore_recette` avec le mot de passe du compte de recette dans `LF_DB_PASSWORD`. Le script contrôle les sommes et l’état du schéma avant l’import. Pour une autre archive, importer le dump dans ce même schéma dédié avec le client MariaDB.

Préparer un stockage distinct pour le conteneur de recette. Récupérer les fichiers persistants de l’archive dans ce stockage et laisser le conteneur initialiser ses propres répertoires de sessions et de cache. Dans une copie privée de la configuration, conserver `APP_KEY`, renseigner l’accès MariaDB du compte de recette et appliquer les réglages ci-dessous pour un accès HTTP sur loopback.

```dotenv
APP_ENV=production
APP_DEBUG=false
APP_URL=https://localhost:18081
DB_CONNECTION=mariadb
DB_DATABASE=lyricflow_restore_recette
DB_USERNAME=lyricflow_restore
DB_URL=
LYRICFLOW_ACCOUNTS_ENABLED=true
LYRICFLOW_EMAIL_ENABLED=false
MAIL_MAILER=array
SESSION_DRIVER=file
SESSION_COOKIE=lyricflow_restore_recette
SESSION_DOMAIN=null
SESSION_SECURE_COOKIE=false
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
STRIPE_DONATION_URL=
STRIPE_DONATION_PAYMENT_LINK_ID=
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
```

Remplacer `DB_USERNAME` par le compte de recette si son nom diffère, puis vérifier sa configuration avec `php deploy/check-restore-config.php FICHIER_ENV lyricflow_restore_recette COMPTE_RECETTE`. On peut exécuter ce contrôle dans l’image restaurée avec `--entrypoint php`, en montant la copie privée en lecture seule. La valeur HTTPS d’`APP_URL` satisfait le contrôle au démarrage.

Lancer le second conteneur avec l’image archivée, le stockage restauré et la configuration validée. Publier le port avec `-p 127.0.0.1:18081:8080` et ouvrir `http://127.0.0.1:18081` depuis l’hôte ou un tunnel SSH réservé à l’opérateur. Réserver `SESSION_SECURE_COOKIE=false` à cette instance HTTP sur loopback.

Se connecter avec les comptes de test. Vérifier les rôles, la bibliothèque privée et ses brouillons dans un profil navigateur neuf, les réglages, les publications et leurs révisions, les notes et la modération. Vérifier dans la base le contenu de toutes les tables migrées, y compris les dons si l’instance les utilise. Consigner le résultat applicatif, puis arrêter l’instance de recette. Voir le [compte rendu de la restauration de test](RECETTE_FIABILITE.md#restauration-sur-une-instance-isolée).
