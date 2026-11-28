# KÓNÉCT — serveur et application

Ce dépôt contient tout KÓNÉCT : le serveur (API), la page d'accueil, l'application web installable (`/app/`) et la console d'administration (`/console`), tous servis par le même serveur. Pour le mettre en ligne : `deploy/MISE-EN-LIGNE.md`.

- **Phase 3** : comptes par code de connexion (aujourd'hui envoyé par e-mail), boutiques et équipes, vérification des boutiques et des livreurs, produits, marketplace, console d'administration.
- **Phase 4** : tarif et délais de livraison selon la distance, portefeuille alimenté par FedaPay, grand livre en partie double.
- **Phase 7** : code QR de remise, colis absent remboursé tout de suite (et retirable vers Mobile Money), factures normalisées e-MECeF ou factures KÓNÉCT, console d'administration pour ordinateur avec double vérification, page d'accueil publique.
- **Phase 6** : versements aux boutiques et aux livreurs, réclamations, avis et score de confiance, notifications sur le téléphone.
- **Phase 5** : catégories propres à chaque boutique, promotions limitées dans le temps, liens de partage avec aperçu sur les réseaux sociaux, fiche publique complète de la boutique (téléphone, position, réseaux sociaux), commandes payées depuis le portefeuille, retrait en boutique, missions des livreurs, suivi du livreur en direct, répartition de l'argent à la remise du colis.

Aucun paiement n'est simulé : un portefeuille n'est crédité qu'après relecture de la transaction chez FedaPay, et la production refuse l'environnement d'essai de FedaPay.

## L'application

La racine du serveur (`/`) mène à la **page d'accueil** qui explique KÓNÉCT (`web/accueil.html`) ; l'application est à `/app/`, la **console d'administration** à `/console`.

Ouvrez `http://localhost:3000/app/` (ou l'adresse de votre serveur). À la première ouverture, l'application demande qui vous êtes : **client**, **vendeur** ou **livreur**. Vient ensuite l'inscription (adresse e-mail et code reçu, puis nom et numéro de téléphone) ; le vendeur enchaîne sur la création de sa boutique, le livreur sur son profil (véhicule, zones, Mobile Money).

Ce profil est enregistré sur le compte (`users.account_type`). Chaque compte ne voit que son espace, plus la page générale (la marketplace) :

- un client achète (panier, portefeuille, commandes) ; un vendeur ou un livreur voit la marketplace mais ne peut pas acheter ;
- le serveur refuse aussi ce qui n'appartient pas au profil : créer une boutique (vendeur), créer un profil livreur (livreur), commander ou recharger (client) — erreur `403 ACCOUNT_TYPE_MISMATCH` ;
- le profil se choisit à l'inscription (`PATCH /v1/me { fullName, accountType }`) et se fige dès qu'il sert (boutique, profil livreur, commande ou dépôt) : `409 ACCOUNT_TYPE_LOCKED`. Le support peut le changer en base si besoin ;
- un employé invité dans une boutique voit aussi l'espace de cette boutique ; l'équipe KÓNÉCT (rôles admin, finance, support, modération) voit en plus l'administration.

Les quatre espaces :

| Espace | Ce qu'on y fait |
|---|---|
| Client | Marketplace et offres en cours, vitrines des boutiques (appeler, itinéraire, WhatsApp, réseaux sociaux), panier multi-boutiques, livraison ou retrait sur place, portefeuille et recharge FedaPay, suivi du livreur sur la carte avec temps restant |
| Boutique | Commandes à accepter, préparer, remettre ; produits, photos, stock ; catégories propres ; promotions datées ; fiche publique ; vérification ; équipe ; partage des produits et de la boutique |
| Livreur | Profil et pièces, courses disponibles dans ses zones, prise de course, itinéraire, partage de position pendant la course, remise contre le code du client, gains |
| Administration | Vérification des pièces, réglages (e-mails, FedaPay, tarif, délais, limites, commissions), dépôts et contrôle comptable ; pour tout le reste, la console sur ordinateur |

L'interface suit un style « verre liquide » : fond de taches de couleur qui bougent lentement, en-tête et barre d'onglets en verre dépoli, goutte qui glisse sous l'onglet actif, grands titres qui se replient au défilement, feuilles qui montent avec un ressort et se ferment d'un geste vers le bas, messages qui s'ouvrent en haut de l'écran. Les animations s'arrêtent si le téléphone demande de réduire les mouvements.

Sur téléphone, « Ajouter à l'écran d'accueil » (ou le bouton « Installer » dans Compte) l'installe comme une application. Elle est écrite sans framework, en HTML, CSS et JavaScript (`web/`), avec la carte Leaflet et les tuiles OpenStreetMap ; elle n'a besoin que du serveur. Pour l'utiliser sur de vrais téléphones, le serveur doit être hébergé en HTTPS (la position GPS et l'installation l'exigent).

Ce n'est pas une application Flutter : l'outil Flutter n'était pas téléchargeable dans l'environnement où elle a été écrite. Les applications natives restent possibles plus tard sur la même API ; l'application web permet de lancer sans attendre la publication dans les stores.

## Prérequis

- Node.js 22.12 ou plus récent (testé avec 22.23)
- PostgreSQL 15 ou plus récent (testé avec 17)
- Docker, facultatif, pour lancer PostgreSQL en local

## Démarrage en local

```bash
npm ci
cp .env.example .env
# Remplacez JWT_SECRET, OTP_PEPPER et SETTINGS_ENCRYPTION_KEY dans .env par trois secrets générés ainsi :
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"

docker compose up -d db          # ou votre propre PostgreSQL, à renseigner dans DATABASE_URL
npm run db:migrate               # crée les tables, les protections et le référentiel (zones, catégories)
npm run start:dev                # http://localhost:3000/v1, documentation sur http://localhost:3000/docs
```

**Se connecter en développement.** On se connecte avec une adresse e-mail ; le fournisseur d'e-mail de développement n'envoie rien : le message s'affiche dans le journal du serveur et le code y est lisible.

**Créer le premier administrateur.** L'API ne permet pas de s'attribuer un rôle d'équipe : le premier se donne en ligne de commande, puis les suivants depuis la console.

```bash
npm run admin:grant -- vous@exemple.bj admin      # rôles possibles : admin, finance, support, moderation
```

## Tests

```bash
npm test             # tout : 68 tests unitaires et 221 tests de bout en bout
npm run test:unit    # sans base de données
npm run test:e2e     # sur un vrai PostgreSQL
npm run typecheck
```

Les tests de bout en bout démarrent eux-mêmes un PostgreSQL 17 embarqué (paquet `embedded-postgres`), sans Docker. Pour utiliser un serveur existant à la place, donnez son adresse sans nom de base : `TEST_PG_SERVER_URL=postgres://konect:konect@localhost:5432 npm run test:e2e`. Une base modèle est migrée une fois, puis chaque fichier de test travaille sur sa propre copie, supprimée à la fin.

Les paiements sont testés contre un faux serveur FedaPay local (`test/fake-fedapay.ts`) et les e-mails contre un faux serveur Brevo et un faux serveur SMTP : aucun appel réel n'est fait pendant les tests, et l'adresse de remplacement `FEDAPAY_API_BASE` est refusée en production.

Ce qui est couvert : connexion (limites d'essais et d'envois, expiration, rotation des sessions et détection de rejeu, y compris avec des requêtes simultanées), compte et adresses, boutiques et permissions de chaque rôle d'employé, produits et règles de prix, photos contrôlées par leur contenu réel, visibilité sur la marketplace, pagination, vérification complète d'une boutique et d'un livreur, suspension, rôles d'équipe, modération, référentiel, taux de commission, refus par la base de toute modification du journal d'audit, santé du service ; et pour la phase 4 : e-mails par Brevo (envoi, réglage chiffré, échec, absence de fournisseur, changement d'adresse), tarif et délais de livraison (calcul, plancher, plafond, distance maximale, épingles), dépôts FedaPay (lien de paiement, signature, relecture, crédit unique y compris avec 8 notifications simultanées, montant falsifié, refus, panne du prestataire, limites), grand livre refusant en base toute opération déséquilibrée ou retouchée.

## Variables d'environnement

Toutes sont lues et vérifiées au démarrage ; le serveur refuse de démarrer si l'une est absente ou incohérente. Le fichier `.env` est chargé s'il existe, sans écraser les variables déjà définies.

| Variable | Défaut | Rôle |
|---|---|---|
| `NODE_ENV` | `development` | `development`, `test` ou `production`. La documentation `/docs` n'est pas publiée en production. |
| `PORT` | `3000` | Port HTTP |
| `DATABASE_URL` | obligatoire | Adresse PostgreSQL |
| `DATABASE_POOL_MAX` | `10` | Connexions simultanées à la base |
| `TRUST_PROXY` | `false` | `true` derrière un proxy inverse, pour lire la vraie adresse IP (limites par IP) |
| `CORS_ORIGINS` | vide | Origines web autorisées, séparées par des virgules. Vide : aucune. Les applications mobiles n'en ont pas besoin. |
| `LOG_LEVEL` | `info` | Niveau du journal |
| `JWT_SECRET` | obligatoire | Secret de signature des sessions, 32 caractères au moins |
| `ACCESS_TOKEN_TTL_SECONDS` | `900` | Durée d'un jeton d'accès (15 min) |
| `REFRESH_TOKEN_TTL_DAYS` | `30` | Durée d'un jeton de renouvellement |
| `OTP_PEPPER` | obligatoire | Secret qui protège les codes stockés, 32 caractères au moins |
| `OTP_TTL_SECONDS` | `300` | Validité d'un code |
| `OTP_MAX_ATTEMPTS` | `5` | Essais par code |
| `OTP_MAX_PER_WINDOW` / `OTP_WINDOW_SECONDS` | `3` / `900` | Codes par numéro sur 15 minutes |
| `OTP_MAX_PER_DAY` | `10` | Codes par numéro et par jour |
| `OTP_MAX_PER_IP_PER_HOUR` | `30` | Codes par adresse IP et par heure |
| `EMAIL_PROVIDER` | `console` | Envoi des codes de connexion : `console` (aucun envoi), `brevo` ou `smtp`. Choisi seul : `brevo` si `BREVO_API_KEY` est donné, sinon `smtp` si `SMTP_HOST` l'est. Le réglage fait ensuite dans la console prime. |
| `EMAIL_FROM` | — | Adresse d'expédition, vérifiée chez le fournisseur d'e-mail |
| `BREVO_API_KEY` | — | Clé d'API Brevo |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_SECURE` | —, `587` | Serveur SMTP (Mailtrap : `live.smtp.mailtrap.io`, port `2525`, identifiant `api`, mot de passe = jeton d'API). `SMTP_SECURE=true` pour le port 465 ; sinon STARTTLS quand le serveur le propose |
| `EMAIL_FROM_NAME` | `KÓNÉCT` | Nom d'expéditeur des e-mails |
| `SETTINGS_ENCRYPTION_KEY` | obligatoire | Chiffre les secrets saisis dans la console (Brevo, FedaPay, e-MECeF), 32 caractères au moins. La changer oblige à ressaisir ces secrets. |
| `PUBLIC_API_URL` | — | Adresse publique de l'API, pour afficher l'adresse de notification à déclarer chez FedaPay |
| `FEDAPAY_API_BASE` | — | Réservé aux tests ; refusé en production |
| `PAYOUT_SYNC_INTERVAL_MS` | `120000` | Relecture des versements en cours chez FedaPay ; `0` la coupe |
| `PUSH_DISPATCH_INTERVAL_MS` | `4000` | Envoi des notifications sur les téléphones ; `0` le coupe |
| `INVOICE_DISPATCH_INTERVAL_MS` | `5000` | Émission des factures (DGI ou KÓNÉCT) ; `0` la coupe |
| `EMCF_API_BASE` | — | Réservé aux tests (faux serveur e-MECeF) ; refusé en production |
| `DISPATCH_INTERVAL_MS` | `10000` | Passage d'une course au livreur suivant quand le délai de réponse est écoulé ; `0` le coupe |
| `DEPOSIT_SYNC_INTERVAL_MS` | `120000` | Relecture chez FedaPay des dépôts restés en attente (notification perdue) ; `0` la coupe |
| `RETENTION_INTERVAL_MS` | `21600000` | Effacement des données arrivées au bout de leur durée de conservation (toutes les 6 h) ; `0` le coupe |
| `FIRST_ADMIN_EMAIL`, `FIRST_ADMIN_PHONE` | — | Hébergeurs sans console (Render) : cette adresse (avec ce numéro, facultatif) devient administrateur au démarrage s'il n'y en a encore aucun ; tant qu'aucun service d'e-mail n'est réglé, son code de connexion est écrit dans le journal du serveur |
| `RENDER_EXTERNAL_URL` | fourni par Render | Sert d'adresse publique tant que `PUBLIC_API_URL` est vide |
| `ANDROID_PACKAGE`, `ANDROID_CERT_SHA256` | — | Application Google Play (Trusted Web Activity) : publie `/.well-known/assetlinks.json`. Empreintes séparées par des virgules |
| `STORAGE_DRIVER` | `local` | `local` (disque), `database` (dans PostgreSQL, pour Render) ou `s3` (stockage objet compatible S3) |
| `STORAGE_LOCAL_DIR` | `./storage` | Dossier des fichiers en mode `local` |
| `S3_BUCKET`, `S3_REGION` | — | Obligatoires en mode `s3` |
| `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | — | Pour un service compatible S3 autre qu'AWS, ou sans rôle machine |
| `UPLOAD_MAX_BYTES` | `5242880` | Taille maximale d'un fichier (5 Mo) |
| `MARKETPLACE_REQUIRES_VERIFICATION` | `true` | `true` : seules les boutiques vérifiées apparaissent sur la marketplace |
| `THROTTLE_LIMIT_PER_MINUTE` | `120` | Requêtes par minute et par adresse IP |

En production, le serveur refuse aussi les secrets d'exemple de `.env.example`.

Les clés FedaPay, le service d'e-mail, le tarif de livraison, les délais et les limites du portefeuille ne sont pas des variables d'environnement : ils se règlent dans la console (routes `/v1/admin/settings/…` et `/v1/admin/delivery/tariffs`), chaque changement exigeant un motif inscrit au journal d'audit.

## Scripts

| Script | Effet |
|---|---|
| `npm run start:dev` | Serveur de développement, rechargé à chaque modification |
| `npm run build` puis `npm start` | Compilation puis serveur de production |
| `npm run db:migrate` | Applique les migrations (développement) |
| `npm run db:migrate:prod` | Applique les migrations depuis le code compilé |
| `npm run db:generate` | Génère une migration après modification de `src/db/schema.ts` |
| `npm run admin:grant -- <adresse e-mail> <rôle> [numéro]` | Donne un rôle d’équipe hors API (compte créé s’il n’existe pas) |

## Organisation du code

```
src/
  main.ts, app.ts, app.module.ts   démarrage, sécurité HTTP, OpenAPI
  config/                          lecture et contrôle de la configuration
  db/                              schéma, migrations, scripts (migrate, admin:grant)
  common/                          erreurs, authentification et permissions, audit,
                                   notifications, fichiers, vérification
  modules/
    auth/        connexion par code, sessions
    account/     mon compte, adresses, notifications
    reference/   zones et catégories publiques
    shops/       boutiques, équipe, documents, produits, catalogue public
    drivers/     profil livreur et documents
    delivery/    tarif et délais de livraison, devis selon la distance
    orders/      commandes, missions des livreurs, suivi en direct
    share/       pages de partage /p et /s, liens des stores
    wallet/      portefeuille, dépôts FedaPay, notifications signées, grand livre
    admin/       console : vérifications, comptes, boutiques, modération,
                 référentiel, commissions, journal
    files/       lecture des fichiers (publics ou privés)
    invoices/    factures e-MECeF et KÓNÉCT, avoirs
    console/     console d'administration, double vérification
    legal/       mentions légales, version des conditions d'utilisation
    health/      supervision
web/             page d’accueil, application installable, console et pages légales (servies à /app/)
android/         application Android (fenêtre dédiée sur https://DOMAINE/app/), construite sur le serveur
deploy/          mise en ligne sur un serveur : installation, https, sauvegardes, mises à jour, application Android
drizzle/         migrations SQL versionnées
test/            tests de bout en bout
```

Monolithe modulaire NestJS 11, PostgreSQL, Drizzle ORM. Chaque module correspond à un domaine du dossier de conception ; ceux des phases suivantes (commandes, livraisons, paiements, litiges) viendront s'ajouter à côté.

## Conventions de l'API

- Toutes les routes commencent par `/v1`. La description complète, avec les champs et les codes d'erreur, est sur `/docs` (et `/docs/openapi.json`).
- **Connexion** : `POST /v1/auth/otp/request` puis `POST /v1/auth/otp/verify` renvoient un jeton d'accès (15 min) et un jeton de renouvellement (30 jours). On envoie le jeton d'accès dans l'en-tête `Authorization: Bearer …`. Un jeton de renouvellement ne sert qu'une fois : le rejouer ferme toutes les sessions qui en descendent.
- **Erreurs** : toujours `{ "error": { "code", "message", "details" } }`. Le code est stable et sert aux applications ; le message est en français et peut s'afficher tel quel.
- **Montants** : en FCFA, nombres entiers. **Taux** : en points de base (1000 = 10 %).
- **Numéros** : 10 chiffres commençant par 01, sous toutes les formes courantes ; stockés en `+229…`.
- **Pagination** : `?limit=` (20 par défaut, 100 au plus) et `?cursor=` ; la réponse contient `items` et `nextCursor` (`null` à la fin).
- **Motifs** : toute action d'administration qui touche un compte, une boutique, un produit, un rôle ou un taux exige un motif, inscrit au journal d'audit.

## Sécurité en place

- Codes de connexion jamais stockés en clair (HMAC avec secret serveur), comparaison à temps constant, compteur d'essais incrémenté de façon atomique ; limites par numéro, par jour et par adresse IP.
- Sessions courtes, jetons de renouvellement stockés sous forme d'empreinte, à usage unique, avec révocation de toute la famille en cas de rejeu.
- Rôles et suspension relus en base à chaque requête : une suspension ou un retrait de rôle s'applique immédiatement, et la suspension ferme toutes les sessions.
- Permissions d'administration et permissions par rôle d'employé définies dans une seule table (`src/common/auth/permissions.ts`) et testées. Une boutique dont on n'est pas membre répond 404, pour ne pas révéler son existence.
- Fichiers reconnus par leur contenu réel (JPEG, PNG, WebP, PDF) et non par leur nom ; pièces de vérification privées, lisibles par le déposant et l'équipe de vérification seulement.
- Journal d'audit et historique des taux de commission en ajout seul : la base refuse toute modification, suppression ou remise à zéro.
- En-têtes de sécurité (helmet), validation stricte des données reçues (champs inconnus refusés), limite globale de requêtes, journaux sans jeton ni contenu de requête.

## Avant une mise en production

**Mise en ligne sur un serveur : suivez `deploy/MISE-EN-LIGNE.md`.** Le script `deploy/installer.sh` installe tout sur un VPS Ubuntu ou Debian (Docker, base PostgreSQL, serveur, https automatique par Caddy et Let's Encrypt, premier administrateur, sauvegarde chaque nuit) ; `deploy/mettre-a-jour.sh` applique une nouvelle version ; `deploy/administrateur.sh` sert de secours. La liste ci-dessous reste à vérifier.

1. **E-mails (Brevo)** : créer le compte, vérifier l'adresse d'expédition (de préférence sur votre domaine), créer une clé d'API, puis les saisir dans la console (Réglages > E-mails) ou dans `BREVO_API_KEY` et `EMAIL_FROM`.
2. **FedaPay** : clé secrète live et secret du point de notification saisis dans la console ; adresse `https://<votre-api>/v1/webhooks/fedapay` déclarée dans le tableau de bord FedaPay ; un dépôt réel de petit montant pour valider le parcours complet. Vérifier auparavant le point réglementaire du portefeuille (voir « Paiements »).
3. **Tarif de livraison** : confirmer ou ajuster le tarif proposé dans la console ; aucune livraison ne se calcule sans tarif.
4. **Stockage objet** : `STORAGE_DRIVER=s3`. Le pilote S3 est écrit mais n'a pas été essayé contre un vrai service : faites un essai de dépôt et de lecture avant l'ouverture.
5. **Base de données** : un rôle applicatif sans droit de superutilisateur ni `TRUNCATE`, propriétaire distinct des tables ; sauvegardes automatiques et essai de restauration.
6. `TRUST_PROXY=true` derrière un proxy inverse, sinon toutes les requêtes semblent venir de la même adresse et les limites par IP se déclenchent pour tout le monde.
7. Secrets générés pour l'environnement, gardés dans un coffre (jamais dans le dépôt ni dans les applications mobiles).
8. Migrations lancées avant chaque déploiement : `node dist/db/migrate.js`.

Le `Dockerfile` et le `docker-compose.yml` sont fournis pour ces étapes ; leur configuration a été validée (`docker compose config`) mais ils n'ont pas pu être lancés dans l'environnement où ce code a été écrit (Docker Hub inaccessible). Le reste du parcours (compilation, migrations, démarrage en mode production, pages web, construction de l'application Android) a été exécuté sur un vrai PostgreSQL.

## Inscription et connexion par e-mail (Brevo ou SMTP)

L'**adresse e-mail** est l'identifiant du compte : on la saisit, un code à 6 chiffres y arrive, et le premier code validé crée le compte (inscription). Pas de mot de passe. Le profil se complète ensuite avec le nom, le **numéro de téléphone** (Mobile Money, livraisons, invitations d'équipe ; un numéro n'appartient qu'à un compte) et le profil client, vendeur ou livreur. Changer l'adresse d'un compte passe par l'équipe (console, Comptes > « E-mail », avec un motif) ou par `deploy/administrateur.sh email`. Limites : par adresse (fenêtre et jour) et par réseau.

Les e-mails partent par l'API transactionnelle de Brevo (`POST https://api.brevo.com/v3/smtp/email`, clé dans l'en-tête `api-key`), en https : cela fonctionne aussi sur les hébergeurs qui ferment les ports SMTP. Le fournisseur se règle dans la console (`PUT /v1/admin/settings/email`, clé chiffrée, e-mail de test) ou par `BREVO_API_KEY` et `EMAIL_FROM`. Autre possibilité, un serveur SMTP (Mailtrap, Brevo SMTP, la messagerie de votre domaine) par les variables `SMTP_*` et `EMAIL_FROM`, envoyé avec Nodemailer ; l'offre gratuite de Render bloque les ports 25, 465 et 587, d'où le port 2525 de Mailtrap. Avec Mailtrap, seul `live.smtp.mailtrap.io` remet les e-mails : `sandbox.smtp.mailtrap.io` les garde dans une boîte d'essai, et le serveur le signale dans son journal. En production sans fournisseur réel, les codes sont refusés (`EMAIL_NOT_CONFIGURED`), sauf celui du premier administrateur (`FIRST_ADMIN_EMAIL`), écrit dans le journal du serveur pour la mise en place.

## Livraison

Le prix dépend de la distance entre le point de retrait de la boutique et l'épingle de l'adresse du client : distance à vol d'oiseau multipliée par un coefficient de détour, puis prix de départ (qui couvre les premiers kilomètres) et prix par kilomètre supplémentaire, arrondi au palier supérieur et borné par un plancher et un plafond. La durée estimée additionne la préparation, le retrait et le trajet à vitesse moyenne.

Tarif proposé, modéré, à confirmer dans la console : 500 FCFA jusqu'à 2 km, puis 150 FCFA par km, plancher 500, plafond 2 500, arrondi à 50, détour × 1,3, 30 km au plus. Exemple : 4,6 km à vol d'oiseau donnent 1 100 FCFA. Repères relevés à Cotonou en 2026 : 1 000 à 2 000 FCFA chez un coursier moto indépendant, 1 200 à 2 500 FCFA chez Gozem. Le calcul ne passe pas par un service de cartographie : il est gratuit et rapide, mais approximatif là où les routes font de grands détours.

## Paiements (FedaPay)

Le client alimente son portefeuille par FedaPay : `POST /v1/wallet/deposits` crée la transaction et renvoie le lien de la page de paiement FedaPay, que l'application ouvre. Le portefeuille n'est crédité qu'après **relecture de la transaction chez FedaPay** (`approved` ou `transferred`, montant identique) : la notification signée ne fait que déclencher cette relecture, et l'application la déclenche aussi au retour de la personne. Le crédit s'écrit en partie double, une seule fois par dépôt, sous verrou.

L'appel à FedaPay est écrit d'après la documentation et le code de la bibliothèque officielle `fedapay` 1.2.5, qui n'est pas utilisée car elle dépend d'une version d'axios vulnérable sans correctif ; la vérification de signature est testée contre un vecteur produit par cette bibliothèque.

**Point à vérifier avant d'ouvrir les dépôts au public.** Garder un solde déposé par des clients pour le dépenser plus tard s'apparente à de la monnaie électronique, que la BCEAO réserve aux établissements agréés. Il faut faire confirmer par un juriste et par FedaPay si le portefeuille KÓNÉCT peut fonctionner sous leur couverture, ou s'il doit être limité (par exemple aux seuls achats sur la plateforme, sans retrait). Les limites de dépôt et de solde, réglables dans la console, sont prudentes en attendant : 200 à 200 000 FCFA par dépôt, 500 000 FCFA de solde au plus.

## Versements aux boutiques et aux livreurs

L'argent d'une commande terminée revient au solde de la boutique (articles) et du livreur (livraison), commissions déduites. La boutique (propriétaire ou comptable) et le livreur demandent un versement vers leur Mobile Money (`POST /v1/shops/{id}/payouts`, `POST /v1/driver/payouts`) :

1. **Demande** : le montant est mis de côté dans le grand livre (`payout:{id}:pending`) ; une seule demande ouverte à la fois ; minimum réglable (1 000 FCFA par défaut).
2. **Validation par l'équipe** (admin ou finance, écran Argent) : envoi par FedaPay (`POST /v1/payouts`, puis `PUT /v1/payouts/start`), ou « payé à la main » avec la référence du paiement (Celtiis, ou tant que les versements FedaPay ne sont pas activés), ou refus motivé.
3. **Confirmation** : le statut est relu chez FedaPay (`sent` ou `failed`) à la notification `payout.*`, toutes les deux minutes, ou à la demande. Un échec rend l'argent au solde.

Avant de recréer un versement, l'API le cherche chez FedaPay par sa référence (`GET /v1/payouts/merchant/{référence}`) : une coupure au mauvais moment ne crée jamais un second envoi.

**À faire avant d'ouvrir les versements :**
- **Activation chez FedaPay.** D'après leur centre d'aide, la fonction n'est disponible que sur demande : écrivez au support FedaPay (support@fedapay.com) pour l'activer sur le compte marchand.
- **Celtiis.** La documentation FedaPay cite MTN et Moov Bénin pour les versements, pas Celtiis : un versement Celtiis se paie à la main.
- **Destinataire.** FedaPay demande un nom, un téléphone et un e-mail. L'API transmet une adresse technique sur le domaine de `PUBLIC_API_URL` (`versement-xxxxxxxx@votre-domaine`), pas l'adresse de connexion du compte, qui reste entre KÓNÉCT et son titulaire.
- **Frais.** Les frais de versement FedaPay ne sont pas encore comptabilisés.

Pendant le délai de réclamation (72 h par défaut), et tant qu'une réclamation est ouverte, l'argent de la commande reste **retenu** sur le solde de la boutique : il ne peut pas être versé.

## Réclamations

Après une commande livrée ou retirée, le client signale un problème dans le délai : commande non reçue, article abîmé, mauvais article, article manquant ou autre. Il peut joindre une photo, privée : seuls le client, la boutique concernée et l'équipe la voient. La boutique (propriétaire ou gérant) répond, puis l'équipe (admin ou support, écran Litiges) tranche :
- **remboursement** sur le portefeuille du client, payé par la boutique (retiré de son solde) ou par KÓNÉCT (geste commercial, compté en charge) ;
- ou **refus** motivé.

Le client et la boutique sont prévenus. Le client peut retirer sa réclamation tant qu'elle n'est pas tranchée.

## Avis et score de confiance (TRUST)

Le client note la boutique et, pour une livraison, le livreur, de 1 à 5, une fois par commande, dans les 30 jours. Les avis publics ne montrent que le prénom de leur auteur. L'équipe peut masquer un avis abusif : il ne compte plus.

Le **score de confiance** (0 à 100) est recalculé à chaque lecture à partir de faits vérifiables :
- **Boutique** : 60 % notes, 25 % commandes menées à bien plutôt que refusées, 15 % réclamations perdues (chacune pèse trois commandes).
- **Livreur** : 75 % notes, 25 % colis non reçus remboursés.

Les notes sont lissées vers 4,2/5 tant qu'il y en a peu : un seul avis ne fait ni ne défait une réputation. Niveaux affichés :

| Niveau | Condition |
|---|---|
| Nouveau | Moins de 3 commandes |
| Excellent | 85 et plus |
| Bon | 70 et plus |
| Moyen | 50 et plus |
| À surveiller | En dessous de 50 |

Le score s'affiche sur la fiche de la boutique et des produits, dans le tableau de bord de la boutique, dans les gains du livreur, et pendant le suivi d'une livraison (note du livreur). L'écran Litiges > Confiance classe boutiques et livreurs du plus bas au plus haut. Les pondérations sont dans `src/modules/trust/trust.service.ts`.

## Notifications sur le téléphone

Les notifications partent aussi sur les téléphones abonnés, même application fermée, par le standard **Web Push** (clés VAPID créées au premier besoin, clé privée chiffrée dans les réglages) :
- **Activation** : la personne l'active dans Compte (« Sur ce téléphone ») ou depuis l'invitation affichée sur son écran d'accueil.
- **Ouverture** : toucher la notification ouvre le bon écran (commande, course, versement…).
- **Sécurité** : le serveur n'envoie qu'aux services de notification des navigateurs (Google, Mozilla, Apple, Microsoft), jamais à une autre adresse.
- **Envoi** : il a lieu juste après l'écriture de la notification, en dehors de la transaction ; une notification de plus d'une heure n'est plus envoyée.
- **Compatibilité** : Chrome et Android, Firefox, et Safari sur iPhone (iOS 16.4 et plus) une fois l'application ajoutée à l'écran d'accueil.

## Remise par code QR

À la remise, le client montre dans son application un **code QR** (ou donne son code à 4 chiffres). Le livreur, ou la boutique pour un retrait, le scanne avec l'application : caméra arrière, lecture par le détecteur du navigateur quand il existe, sinon par la bibliothèque jsQR (incluse, licence Apache 2.0). Le QR contient un lien `…/app/#/remise/{commande}/{code}` : lu par l'appareil photo du téléphone, il ouvre l'application sur un écran de confirmation. Un QR d'une autre commande est refusé avant tout envoi. Le serveur vérifie le code comme avant (5 erreurs bloquent la remise) et note au journal le canal utilisé (`via: qr` ou `code`). Le QR vaut signature de réception : l'application rappelle au client de ne le montrer qu'avec le colis en main.

## Colis absent

Si le colis n'est pas remis (ni code ni QR validé), le client le signale depuis la commande, une fois passé un délai après l'acceptation de la boutique (`missingReportMinutes`, 90 minutes par défaut, réglable). Il est **remboursé tout de suite** sur son portefeuille ; la commande est annulée ; la boutique et le livreur sont prévenus. Un colis déjà parti avec le livreur doit revenir à la boutique : le livreur le voit dans ses courses, la boutique confirme le retour. L'incident compte dans le score de confiance de la boutique (colis jamais parti) ou du livreur (colis en route). Après la remise, le bouton disparaît : il reste la réclamation.

**Retrait vers Mobile Money.** L'argent remboursé (colis absent, réclamation) peut repartir sur le Mobile Money du client, **toujours vers le numéro de son compte**. MTN et Moov partent tout de suite par FedaPay si l'envoi automatique est activé (réglage `autoSendClient`) ; Celtiis, ou un envoi refusé par FedaPay, attend l'équipe. L'argent rechargé, lui, sert aux achats et ne se retire pas (prudence vis-à-vis des règles de la BCEAO sur la monnaie électronique). Minimum et plafond par 24 heures se règlent dans la console.

## Factures

À chaque remise (code ou QR validé), une facture est préparée dans la même transaction, puis émise :

- **Facture normalisée e-MECeF** si la boutique a renseigné son **IFU** et son **jeton e-MECeF** (Boutique > Compte > Facturation). Le jeton est d'abord essayé auprès de la DGI (`GET /api/info/status`) : l'IFU qu'il porte doit être celui de la boutique, et il doit être valable. Il est ensuite gardé chiffré. À l'émission : `POST /api/invoice` (articles, groupe de taxe de chaque produit ou celui de la boutique, client, moyen de paiement), contrôle du total calculé par la DGI, puis `PUT /api/invoice/{uid}/confirm`. La facture porte le code MECeF/DGI, le QR, le NIM, les compteurs et la date de la DGI. Si la DGI calcule un autre total que celui payé, la facture est annulée chez elle et marquée « non émise ».
- **Facture KÓNÉCT** sinon : établie par KÓNÉCT pour le compte de la boutique, et marquée clairement « non normalisée ».

Le client la reçoit dans la commande (notification), peut l'imprimer ou l'enregistrer en PDF, et la partager par un lien qui ne montre pas son téléphone. Un remboursement de réclamation pris sur la boutique donne une **facture d'avoir** liée à la facture d'origine ; un remboursement partiel est réparti entre les groupes de taxe au prorata, au franc près. Une finalisation restée sans réponse n'est jamais refaite à l'aveugle : la facture passe « à vérifier » (dans la console), à contrôler dans l'espace e-MECeF de la boutique.

**À savoir :**
- L'adresse de test e-MECeF est celle de la documentation DGI (`developper.impots.bj/sygmef-emcf`). L'adresse de production (`sygmef.impots.bj/emcf`) est celle des bibliothèques publiques d'intégration : à confirmer avec la DGI lors de l'activation.
- Les taux des groupes de taxe sont lus à la DGI avec le jeton de la boutique ; l'application n'en invente pas.
- La livraison n'entre pas dans la facture de la boutique : c'est un service KÓNÉCT.
- Quelles entreprises doivent émettre des factures normalisées dépend de leur régime fiscal : chaque boutique le vérifie avec son conseil.

## Console d'administration

À `/console`, pour ordinateur, réservée à l'équipe (rôles admin, finance, support, modération) :

| Page | Contenu |
|---|---|
| Tableau de bord | Commissions perçues de la période (sur les ventes, sur les courses, jour par jour), ventes, incidents, remboursements, versements, grand livre, choses à traiter |
| Commissions perçues | Par jour, par mois ou par boutique, export CSV |
| Vérifications, Livreurs | Pièces à contrôler ; dossier complet de chaque livreur (véhicule, plaque, zones, Mobile Money, pièces, confiance, courses), validation pièce par pièce, suspension |
| Boutiques, Produits, Comptes | Recherche, suspension et réactivation, retrait de produits |
| Commandes | Recherche par numéro, boutique ou téléphone ; dossier complet (étapes, argent, factures, réclamation, écritures, journal) |
| Litiges, Argent, Factures | Réclamations à trancher, versements et retraits à valider, factures en échec ou à vérifier |
| Équipe, Réglages, Journal, Sécurité | Rôles, tous les réglages, journal d'audit, règle de double vérification |

**Double vérification.** Entrer dans la console exige, après le code reçu par e-mail, le code à 6 chiffres d'une application d'authentification (TOTP, RFC 6238 : Google Authenticator, Microsoft Authenticator, 2FAS…). Le secret est gardé chiffré ; un code ne sert qu'une fois ; 5 erreurs bloquent 15 minutes ; une vérification vaut 12 heures pour la session (elle suit les renouvellements de session). Dès qu'un membre l'a activée, **toute** l'administration la lui demande, y compris dans l'application mobile (qui affiche alors la demande de code). Un administrateur peut la rendre **obligatoire pour toute l'équipe** (page Sécurité) et réinitialiser celle d'un membre qui a perdu son téléphone.

## Attribution des courses

Une course prête est d'abord proposée **au livreur en ligne le plus proche de la boutique, seul** : livreur vérifié, de la zone, sans course en cours, dont la position date de moins de 10 minutes. Il a le délai « réponse du livreur » (3 minutes par défaut, réglable) pour l'accepter ; l'application lui montre un compte à rebours et un bouton « Pas cette fois ». S'il décline ou ne répond pas, la course passe au suivant ; quand il n'y a plus personne à inviter (ou aucun livreur en ligne), elle est proposée à tous les livreurs de la zone. Un livreur qui rend une course ne se la voit pas reproposer.

## Stock et promotions

Le client voit la **quantité en stock** de chaque produit et de chaque déclinaison (« 14 en stock », « Plus que 2 en stock », « Épuisé ») et ne peut pas mettre au panier plus que ce qui reste. La page d'une boutique affiche le nombre de ses produits et tout son catalogue, par pages de 40. Un produit en promotion porte une **étiquette orange** « −20 % Promo » sur sa photo, son prix réduit en orange, l'ancien prix barré et la fin de l'offre ; la boutique voit la même étiquette dans sa liste de produits.

## Pages légales et données personnelles

- **Pages** : `cgu.html`, `cgv.html`, `confidentialite.html`, `mentions-legales.html`, `suppression-compte.html` (aussi à `/cgu`, `/cgv`, `/confidentialite`, `/mentions-legales`, `/suppression-compte`). Elles se remplissent avec les mentions saisies dans la console (Réglages > Mentions légales, servies par `GET /v1/legal`) et affichent un avertissement tant qu'elles sont incomplètes. Textes rédigés d'après le fonctionnement réel de l'application et la loi n° 2017-20 portant Code du numérique (livre V) : **à faire relire par un juriste**.
- **Acceptation** : case à cocher à la connexion, enregistrée avec sa version (`terms_accepted_at`, `terms_version`). Changer la version dans la console redemande l'acceptation à chacun. Commander, ouvrir une boutique ou devenir livreur est refusé (`TERMS_REQUIRED`) sans acceptation.
- **Suppression de compte** (Compte > « Supprimer mon compte », `POST /v1/me/delete`) : refusée tant qu'il reste de l'argent, une commande, une course, un retrait, un dépôt, une réclamation ou une boutique à son nom (le serveur donne la liste des raisons). Sinon le nom, le numéro, les adresses, les notifications, les sessions et les accès sont effacés ; commandes, factures et écritures restent, rattachées à un compte anonyme. Le numéro peut ouvrir un nouveau compte.
- **Conservation** : codes de connexion 30 jours, sessions expirées 30 jours, positions des livreurs 30 jours, trajets 6 mois, notifications 12 mois ; effacement automatique.
- **Factures au nom d'une entreprise** : le client peut donner une raison sociale et un IFU (Compte) ; ils figurent sur ses factures, et l'IFU est transmis à l'e-MECeF.

## Application réservée au téléphone

L'application (`/app/`) ne s'ouvre que sur téléphone ou tablette, y compris dans l'application Android. Sur ordinateur, elle affiche un code QR et l'adresse à ouvrir sur le téléphone ; la console d'administration (`/console`) reste, elle, sur ordinateur. La page d'accueil a une section **Installer l'application** : sur Android, le bouton déclenche l'installation proposée par le navigateur (application installée avec son icône, notifications comprises), avec en plus le fichier Android s'il a été construit ; sur iPhone, les trois gestes de Safari ; sur ordinateur, un code QR qui ouvre cette section sur le téléphone.

## Hébergement sur Render

`render.yaml` crée d'un coup sur Render le service web (image Docker) et la base PostgreSQL, avec des secrets générés par Render. À chaque démarrage, le serveur applique lui-même les migrations et nomme le premier administrateur (`FIRST_ADMIN_EMAIL`), quelle que soit la commande de lancement. S'il manque des fichiers dans `drizzle/` (envoi partiel sur GitHub), il refuse de démarrer et dit lesquels. Les fichiers (photos, pièces) sont gardés dans la base (`STORAGE_DRIVER=database`, table `file_blobs`), car le disque d'un service Render s'efface à chaque redémarrage. Si `EMAIL_PROVIDER` n'est pas donné, Brevo est choisi dès que sa clé est présente. Guide pas à pas : `deploy/RENDER.md`.

## Application Android

`deploy/application-android.sh` construit sur le serveur une application Android (`bj.konect.app`) qui ouvre `https://DOMAINE/app/` dans une fenêtre dédiée : caméra pour le QR, position pour les courses, envoi de photos, page de paiement FedaPay ; les autres liens (WhatsApp, appels, cartes) s'ouvrent dans les applications du téléphone. Les mises à jour du site y arrivent sans la reconstruire. Outils pris dans les paquets Debian/Ubuntu (aucun SDK Google à télécharger) ; clé de signature créée au premier passage dans `deploy/android/`, jamais dans le dépôt ni dans l'image. Le fichier est publié à `https://DOMAINE/android` et proposé sur la page d'accueil. Les notifications sur le téléphone ne fonctionnent pas dans cette fenêtre (limite d'Android) : elles marchent dans l'application installée depuis Chrome, et dans la version Google Play décrite dans `deploy/GOOGLE-PLAY.md`.

## Frais FedaPay et dépôts en attente

Les frais FedaPay de votre contrat (en %, sur les dépôts et sur les versements) se saisissent dans la console (Réglages > Versements). Ils sont comptés en **charge** de KÓNÉCT : le client est crédité du montant entier, la boutique et le livreur reçoivent le leur. Les dépôts restés en attente plus d'une minute (notification FedaPay perdue) sont relus seuls toutes les deux minutes pendant 48 heures.

## Équipe de la boutique

Inviter un numéro sans compte peut lui envoyer un e-mail avec le lien de l'application (si son adresse est donnée) ; l'invitation s'active à sa première connexion avec ce numéro. Le propriétaire peut **transmettre la boutique** à un membre actif (Équipe > « Transmettre ») : il en devient gérant.

## Limites connues

- Le suivi en direct passe par la mémoire du serveur : à plusieurs serveurs, il faudra un relais (Redis).
- Aucun taux de commission n'est fixé par défaut : la console le demande explicitement.
- Brevo, les versements FedaPay et l'e-MECeF ne sont essayés ici que contre des faux serveurs : un premier essai réel reste à faire avec les comptes de production (et la plateforme de test de la DGI pour l'e-MECeF).
- L'application Android n'a pas été essayée ici sur un vrai téléphone : seule sa construction et sa signature l'ont été.

## Routes

Liste générée depuis la description OpenAPI (191 opérations documentées).


**Connexion**

| Méthode | Route | Rôle |
|---|---|---|
| POST | `/v1/auth/otp/request` | Envoyer un code de connexion à une adresse e-mail (inscription au premier code validé) |
| POST | `/v1/auth/otp/verify` | Vérifier le code et ouvrir une session ; crée le compte au premier passage |
| POST | `/v1/auth/refresh` | Renouveler la session ; chaque jeton de renouvellement ne sert qu’une fois |
| POST | `/v1/auth/logout` | Fermer la session |

**Mon compte**

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/v1/me` | Mon compte, mes rôles, mes boutiques ; accessible même suspendu pour afficher le motif |
| PATCH | `/v1/me` | Modifier mon nom ou mon profil (client, vendeur, livreur) |
| POST | `/v1/me/terms` | Accepter les conditions d’utilisation et la politique de confidentialité en vigueur |
| POST | `/v1/me/delete` | Supprimer mon compte : définitif, refusé tant qu’il reste de l’argent ou une opération en cours |
| GET | `/v1/me/addresses` | Mes adresses de livraison |
| POST | `/v1/me/addresses` | Ajouter une adresse ; la première devient l’adresse par défaut |
| PATCH | `/v1/me/addresses/{id}` | Modifier une adresse |
| DELETE | `/v1/me/addresses/{id}` | Supprimer une adresse |
| GET | `/v1/me/notifications` | Mes notifications, les plus récentes d’abord |
| POST | `/v1/me/notifications/{id}/read` | Marquer une notification comme lue |

**Référentiel**

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/v1/zones` | Zones desservies |
| GET | `/v1/categories` | Catégories de produits |

**Boutiques**

| Méthode | Route | Rôle |
|---|---|---|
| POST | `/v1/shops` | Créer une boutique ; le créateur en devient propriétaire |
| GET | `/v1/shops/mine` | Les boutiques dont je fais partie, avec mon rôle |
| GET | `/v1/shops/{shopId}` | Fiche de la boutique et état de sa vérification |
| PATCH | `/v1/shops/{shopId}` | Modifier la boutique (propriétaire, gérant) |
| GET | `/v1/shops/{shopId}/members` | Équipe de la boutique |
| POST | `/v1/shops/{shopId}/members` | Ajouter un employé par son numéro (propriétaire) |
| PATCH | `/v1/shops/{shopId}/members/{memberId}` | Changer le rôle d’un employé (propriétaire) |
| DELETE | `/v1/shops/{shopId}/members/{memberId}` | Retirer un employé (propriétaire) |
| POST | `/v1/shops/{shopId}/members/{memberId}/make-owner` | Transmettre la boutique à un membre actif ; vous devenez gérant (propriétaire) |
| GET | `/v1/shops/{shopId}/documents` | Pièces de vérification et leur état (propriétaire) |
| POST | `/v1/shops/{shopId}/documents` | Déposer une pièce : JPEG, PNG, WebP ou PDF (propriétaire) |
| GET | `/v1/shops/{shopId}/products` | Produits de la boutique, tous statuts sauf archivés et retirés par défaut |
| POST | `/v1/shops/{shopId}/products` | Créer un produit (propriétaire, gérant, vente) |
| GET | `/v1/shops/{shopId}/products/{productId}` | Détail d’un produit avec stock par déclinaison |
| PATCH | `/v1/shops/{shopId}/products/{productId}` | Modifier un produit, son statut ou ses déclinaisons |
| DELETE | `/v1/shops/{shopId}/products/{productId}` | Archiver un produit |
| POST | `/v1/shops/{shopId}/products/{productId}/images` | Ajouter une photo : JPEG, PNG ou WebP, 8 au plus |
| DELETE | `/v1/shops/{shopId}/products/{productId}/images/{imageId}` | Retirer une photo |
| GET | `/v1/shops/{shopId}/categories` | Catégories créées par la boutique, avec le nombre de produits actifs |
| POST | `/v1/shops/{shopId}/categories` | Créer une catégorie propre à la boutique |
| PATCH | `/v1/shops/{shopId}/categories/{categoryId}` | Renommer ou déplacer une catégorie |
| DELETE | `/v1/shops/{shopId}/categories/{categoryId}` | Supprimer une catégorie ; ses produits restent en vente |
| GET | `/v1/shops/{shopId}/promotions` | Offres de la boutique : en cours, programmées, terminées, annulées |
| POST | `/v1/shops/{shopId}/promotions` | Créer une offre limitée dans le temps : remise en % ou prix promotionnel |
| POST | `/v1/shops/{shopId}/promotions/{promotionId}/cancel` | Arrêter une offre avant sa fin |
| GET | `/v1/shops/{shopId}/orders` | Commandes reçues par la boutique |
| GET | `/v1/shops/{shopId}/orders/{orderId}` | Détail d’une commande reçue |
| POST | `/v1/shops/{shopId}/orders/{orderId}/accept` | Accepter la commande et commencer la préparation |
| POST | `/v1/shops/{shopId}/orders/{orderId}/reject` | Refuser la commande ; le client est remboursé et le stock rendu |
| POST | `/v1/shops/{shopId}/orders/{orderId}/ready` | Commande prête : course proposée aux livreurs, ou client prévenu pour le retrait |
| POST | `/v1/shops/{shopId}/orders/{orderId}/collect` | Retrait en boutique : saisir le code du client |
| POST | `/v1/shops/{shopId}/orders/{orderId}/returned` | Le livreur a rapporté le colis d’une course annulée |
| GET | `/v1/shops/{shopId}/balance` | Montant dû à la boutique pour les commandes remises |

**Marketplace**

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/v1/catalog/products` | Produits visibles sur la marketplace, les plus récents d’abord |
| GET | `/v1/catalog/products/{id}` | Fiche produit publique |
| GET | `/v1/catalog/shops/{slug}` | Vitrine publique d’une boutique et ses produits |
| GET | `/v1/catalog/products/{id}/share` | Lien de partage d’un produit et texte prêt à publier |
| GET | `/v1/catalog/shops/{slug}/share` | Lien de partage d’une boutique |
| GET | `/v1/catalog/app-links` | Liens des stores, quand l’application y est publiée |

**Livreur**

| Méthode | Route | Rôle |
|---|---|---|
| POST | `/v1/driver/profile` | Devenir livreur : véhicule, zones, compte de versement |
| GET | `/v1/driver/profile` | Mon profil livreur et l’état de ma vérification |
| PATCH | `/v1/driver/profile` | Modifier mon profil ; le véhicule est verrouillé après vérification |
| GET | `/v1/driver/documents` | Mes pièces de vérification |
| POST | `/v1/driver/documents` | Déposer une pièce : JPEG, PNG, WebP ou PDF |
| GET | `/v1/driver/missions/available` | Courses à prendre dans mes zones |
| GET | `/v1/driver/missions/current` | Ma course en cours, avec le contact du client |
| POST | `/v1/driver/missions/{id}/accept` | Prendre une course ; le premier livreur l’obtient |
| POST | `/v1/driver/missions/{id}/decline` | Décliner une course qui m’est proposée : elle passe au livreur suivant |
| POST | `/v1/driver/missions/{id}/release` | Rendre une course avant d’avoir retiré le colis |
| POST | `/v1/driver/missions/{id}/pickup` | Colis retiré à la boutique |
| POST | `/v1/driver/missions/{id}/deliver` | Colis remis : saisir le code du client |
| GET | `/v1/driver/returns` | Colis à rapporter aux boutiques (courses annulées colis en main) |
| POST | `/v1/driver/location` | Envoyer ma position (toutes les 5 à 10 secondes pendant une course) |
| GET | `/v1/driver/earnings` | Mes gains : solde dû et dernières courses livrées |

**Livraison**

| Méthode | Route | Rôle |
|---|---|---|
| POST | `/v1/delivery/quote` | Prix et durée estimée d’une livraison, selon la distance entre la boutique et mon adresse |

**Portefeuille**

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/v1/wallet` | Mon solde, mes dépôts en attente et les montants que je peux déposer |
| GET | `/v1/wallet/history` | Mouvements de mon portefeuille, les plus récents d’abord ; montant positif = entrée |
| POST | `/v1/wallet/deposits` | Démarrer un dépôt : renvoie le lien de la page de paiement FedaPay à ouvrir |
| GET | `/v1/wallet/deposits/{id}` | État d’un dépôt ; interroge FedaPay s’il est encore en attente |
| GET | `/v1/wallet/withdrawals/funds` | Argent remboursé que je peux retirer vers mon Mobile Money |
| GET | `/v1/wallet/withdrawals` | Mes retraits |
| POST | `/v1/wallet/withdrawals` | Retirer un remboursement vers le numéro de mon compte (envoi immédiat par FedaPay si possible) |
| POST | `/v1/wallet/withdrawals/{payoutId}/cancel` | Annuler un retrait qui attend encore l’équipe |

**Commandes**

| Méthode | Route | Rôle |
|---|---|---|
| POST | `/v1/orders` | Commander le panier : une commande par boutique, payée depuis le portefeuille |
| GET | `/v1/orders` | Mes commandes, les plus récentes d’abord |
| GET | `/v1/orders/{id}` | Détail d’une de mes commandes, avec le code de remise et la fiche de la boutique |
| POST | `/v1/orders/{id}/cancel` | Annuler tant que la boutique n’a pas accepté ; remboursement immédiat |
| POST | `/v1/orders/{id}/missing` | Colis non reçu (code ni QR validés, délai passé) : remboursement immédiat sur le portefeuille |
| GET | `/v1/orders/{id}/tracking` | Position du livreur, trajet, distance et temps restants |
| GET | `/v1/orders/{id}/tracking/stream` | Suivi en direct (Server-Sent Events) : un message à chaque position ou changement d’état |

**Administration : réglages**

| Méthode | Route | Rôle |
|---|---|---|
| PUT | `/v1/admin/settings/app-links` | Liens Google Play et App Store affichés sur les pages de partage |
| GET | `/v1/admin/settings/email` | Service d’e-mail en place (codes de connexion), sans secret |
| PUT | `/v1/admin/settings/email` | Choisir le service d’e-mail et enregistrer la clé Brevo ; la clé est chiffrée |
| POST | `/v1/admin/settings/email/test` | Envoyer un e-mail de test |
| GET | `/v1/admin/delivery/tariffs` | Tarif de livraison en vigueur, historique et tarif proposé |
| POST | `/v1/admin/delivery/tariffs` | Fixer un nouveau tarif de livraison ; l’historique ne se modifie jamais |
| GET | `/v1/admin/settings/delays` | Délais : invitation, préparation, retrait, vitesse moyenne, réclamation |
| PUT | `/v1/admin/settings/delays` | Modifier les délais |
| GET | `/v1/admin/settings/fedapay` | Réglage FedaPay sans secret, et adresse de notification à déclarer chez FedaPay |
| PUT | `/v1/admin/settings/fedapay` | Enregistrer les clés FedaPay ; chiffrées, jamais renvoyées |
| POST | `/v1/admin/settings/fedapay/test` | Vérifier que FedaPay accepte la clé enregistrée |
| GET | `/v1/admin/settings/wallet` | Limites des dépôts et des soldes |
| PUT | `/v1/admin/settings/wallet` | Modifier les limites, ou suspendre les dépôts |
| GET | `/v1/admin/deposits` | Dépôts, les plus récents d’abord |
| POST | `/v1/admin/deposits/{id}/sync` | Relire un dépôt chez FedaPay et appliquer son état |
| GET | `/v1/admin/ledger/check` | Contrôle comptable : livre équilibré, argent reçu face aux soldes dus |

**Versements**

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/v1/shops/{shopId}/funds` | Solde de la boutique : total, retenu pendant le délai de réclamation, disponible pour un versement |
| GET | `/v1/shops/{shopId}/payouts` | Versements de la boutique, les plus récents d’abord |
| POST | `/v1/shops/{shopId}/payouts` | Demander le versement du solde disponible sur un compte Mobile Money (propriétaire ou comptable) |
| POST | `/v1/shops/{shopId}/payouts/{payoutId}/cancel` | Retirer une demande pas encore traitée ; l’argent revient au solde |
| GET | `/v1/driver/funds` | Mes gains disponibles pour un versement |
| GET | `/v1/driver/payouts` | Mes versements |
| POST | `/v1/driver/payouts` | Demander le versement de mes gains sur mon Mobile Money |
| POST | `/v1/driver/payouts/{payoutId}/cancel` | Retirer ma demande pas encore traitée |

**Administration**

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/v1/admin/payouts` | Versements : d’abord ceux à traiter |
| POST | `/v1/admin/payouts/{id}/approve` | Valider et envoyer par FedaPay (versements activés sur le compte FedaPay) |
| POST | `/v1/admin/payouts/{id}/reject` | Refuser : l’argent revient au solde du bénéficiaire |
| POST | `/v1/admin/payouts/{id}/paid-manually` | Marquer comme payé hors de FedaPay, avec la référence du paiement |
| POST | `/v1/admin/payouts/{id}/sync` | Relire l’état chez FedaPay |
| GET | `/v1/admin/settings/payouts` | Règles des versements |
| PUT | `/v1/admin/settings/payouts` | Modifier le minimum de versement |
| GET | `/v1/admin/claims` | Réclamations : d’abord celles à trancher |
| POST | `/v1/admin/claims/{id}/decision` | Trancher : rembourser le client (payé par la boutique ou par KÓNÉCT) ou refuser |
| GET | `/v1/admin/trust` | Boutiques ou livreurs, du score de confiance le plus bas au plus haut |
| GET | `/v1/admin/reviews` | Derniers avis laissés par les clients |
| POST | `/v1/admin/reviews/{id}/hide` | Masquer un avis abusif (il ne compte plus dans le score) |
| GET | `/v1/admin/invoices` | Factures de la plateforme ; d’abord celles en échec ou à vérifier |
| POST | `/v1/admin/invoices/{id}/retry` | Relancer une facture en échec ou à vérifier |
| GET | `/v1/admin/reports/summary` | Tableau de bord : ventes, commissions perçues, remboursements, versements, choses à traiter |
| GET | `/v1/admin/reports/commissions` | Commissions perçues par jour, par mois ou par boutique |
| GET | `/v1/admin/orders` | Rechercher des commandes (numéro, boutique, téléphone du client) |
| GET | `/v1/admin/orders/{id}` | Dossier complet d’une commande : articles, course, factures, réclamation, écritures, journal |
| GET | `/v1/admin/drivers` | Livreurs : d’abord ceux à vérifier |
| GET | `/v1/admin/drivers/{id}` | Dossier d’un livreur : véhicule, pièces, zones, confiance, courses |
| GET | `/v1/admin/products` | Rechercher des produits à modérer |
| GET | `/v1/admin/team` | Membres de l’équipe, rôles et double vérification |
| POST | `/v1/admin/users/{id}/mfa/reset` | Réinitialiser la double vérification d’un membre (téléphone perdu) |
| GET | `/v1/admin/settings/security` | Règle de double vérification de l’équipe |
| PUT | `/v1/admin/settings/security` | Rendre la double vérification obligatoire (ou non) pour toute l’équipe |
| GET | `/v1/admin/overview` | Compteurs de la console |
| GET | `/v1/admin/verifications` | Pièces en attente de contrôle, les plus anciennes d’abord |
| POST | `/v1/admin/documents/{id}/decision` | Accepter ou refuser une pièce ; le refus exige un motif |
| GET | `/v1/admin/users` | Rechercher des comptes |
| GET | `/v1/admin/users/{id}` | Fiche d’un compte |
| POST | `/v1/admin/users/{id}/suspend` | Suspendre un compte : sessions fermées immédiatement |
| POST | `/v1/admin/users/{id}/reactivate` | Réactiver un compte |
| POST | `/v1/admin/users/{id}/email` | Changer l’adresse e-mail de connexion d’un compte |
| POST | `/v1/admin/users/{id}/roles` | Donner ou retirer un rôle d’équipe (admin, finance, support, moderation) |
| GET | `/v1/admin/shops` | Rechercher des boutiques |
| POST | `/v1/admin/shops/{id}/suspend` | Suspendre une boutique : retirée de la marketplace |
| POST | `/v1/admin/shops/{id}/reactivate` | Réactiver une boutique |
| POST | `/v1/admin/products/{id}/remove` | Retirer un produit du catalogue (modération) |
| POST | `/v1/admin/products/{id}/restore` | Rétablir un produit retiré, en brouillon |
| GET | `/v1/admin/zones` | Toutes les zones, actives ou non |
| POST | `/v1/admin/zones` | Ouvrir une zone |
| PATCH | `/v1/admin/zones/{code}` | Modifier ou fermer une zone |
| GET | `/v1/admin/categories` | Toutes les catégories, actives ou non |
| POST | `/v1/admin/categories` | Créer une catégorie |
| PATCH | `/v1/admin/categories/{code}` | Modifier ou fermer une catégorie |
| GET | `/v1/admin/commission-rates` | Taux en vigueur et historique complet |
| POST | `/v1/admin/commission-rates` | Fixer un nouveau taux ; l’historique ne se modifie jamais |
| GET | `/v1/admin/audit-logs` | Journal d’audit, le plus récent d’abord |

**Réclamations**

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/v1/orders/{orderId}/after-sale` | Après-vente d’une commande : réclamation possible ou en cours, avis à donner |
| POST | `/v1/orders/{orderId}/claim` | Signaler un problème sur une commande reçue, dans le délai de réclamation |
| POST | `/v1/orders/{orderId}/claim/photo` | Joindre une photo à la réclamation (JPEG, PNG, WebP) |
| POST | `/v1/orders/{orderId}/claim/withdraw` | Retirer ma réclamation |
| GET | `/v1/shops/{shopId}/claims` | Réclamations des clients de la boutique : d’abord celles en cours |
| GET | `/v1/shops/{shopId}/orders/{orderId}/claim` | Réclamation sur une commande de la boutique, s’il y en a une |
| POST | `/v1/shops/{shopId}/claims/{claimId}/reply` | Répondre à une réclamation (propriétaire ou gérant) |

**Avis et confiance**

| Méthode | Route | Rôle |
|---|---|---|
| POST | `/v1/orders/{id}/review` | Noter la boutique (et le livreur) après une commande reçue ; une fois par commande |
| GET | `/v1/catalog/shops/{slug}/reviews` | Derniers avis des clients sur une boutique |
| GET | `/v1/shops/{shopId}/trust` | Score de confiance de ma boutique et ce qui le compose |
| GET | `/v1/driver/trust` | Mon score de confiance de livreur |

**Notifications sur le téléphone**

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/v1/push/key` | Clé publique VAPID, à passer à pushManager.subscribe() |
| POST | `/v1/me/push-subscriptions` | Recevoir les notifications sur ce téléphone |
| GET | `/v1/me/push-subscriptions` | Mes téléphones abonnés |
| POST | `/v1/me/push-subscriptions/remove` | Ne plus recevoir les notifications sur ce téléphone |
| POST | `/v1/me/push-subscriptions/test` | Envoyer une notification d’essai à mes téléphones |

**Factures**

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/v1/shops/{shopId}/invoicing` | Réglages de facturation : IFU, facture normalisée e-MECeF ou facture KÓNÉCT |
| PUT | `/v1/shops/{shopId}/invoicing` | Enregistrer les réglages ; le jeton e-MECeF est vérifié auprès de la DGI avant activation |
| POST | `/v1/shops/{shopId}/invoicing/disable-emecef` | Arrêter la facture normalisée et effacer le jeton |
| GET | `/v1/shops/{shopId}/invoicing/tax-rates` | Taux des groupes de taxe, lus à la DGI avec le jeton de la boutique |
| GET | `/v1/shops/{shopId}/invoices` | Factures de la boutique ; d’abord celles en échec |
| POST | `/v1/shops/{shopId}/invoices/{invoiceId}/retry` | Relancer une facture non émise |
| GET | `/v1/orders/{orderId}/invoices` | Factures d’une de mes commandes |
| GET | `/v1/invoices/{id}` | Une facture (client, boutique ou équipe) |
| GET | `/v1/invoices/shared/{token}` | Facture partagée par lien (sans connexion, sans le téléphone du client) |

**Sécurité de l’équipe**

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/v1/me/mfa` | État de ma double vérification et de cette session |
| POST | `/v1/me/mfa/setup` | Créer le secret à scanner dans l’application d’authentification |
| POST | `/v1/me/mfa/enable` | Activer avec un premier code ; la session en cours est vérifiée |
| POST | `/v1/me/mfa/verify` | Vérifier cette session (valable 12 heures) |

**Informations légales**

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/v1/legal` | Éditeur, hébergeur et version des conditions : affichés par les pages légales |
| PUT | `/v1/admin/settings/legal` | Renseigner les mentions légales et la version des conditions d’utilisation |

**Fichiers**

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/v1/files/{id}` | Lire un fichier ; jeton exigé pour les pièces privées |

**Supervision**

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/v1/health` | État du service et de la base ; 503 si la base ne répond pas |
