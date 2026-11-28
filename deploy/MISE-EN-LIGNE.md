# Mettre KÓNÉCT en ligne

Un seul serveur fait tout fonctionner, à une seule adresse :

| Adresse | Ce qu'on y trouve |
|---|---|
| `https://votre-domaine` | La page d'accueil, qui explique KÓNÉCT |
| `https://votre-domaine/app/` | L'application des clients, vendeurs et livreurs (s'installe sur les téléphones avec son icône) |
| `https://votre-domaine/console` | La console d'administration de l'équipe, sur ordinateur |
| `https://votre-domaine/android` | L'application Android à installer (si vous l'avez construite) |
| `https://votre-domaine/confidentialite`, `/cgu`, `/cgv`, `/mentions-legales`, `/suppression-compte` | Les pages légales |

Le serveur garde aussi la base de données et les fichiers (photos des produits, pièces des livreurs et des boutiques).

## Ce qu'il faut préparer

1. **Un serveur (VPS)** chez l'hébergeur de votre choix (OVHcloud, Hetzner, Contabo, Scaleway…) :
   - système Ubuntu 24.04 (ou 22.04, ou Debian 12) ;
   - 2 Go de mémoire et 40 Go de disque au minimum.

   L'hébergeur vous donne son **adresse IP** et un accès administrateur (mot de passe root ou clé SSH).
2. **Un nom de domaine**, par exemple `konect.bj` ou `konect-benin.com`, acheté chez un vendeur de domaines. Dans son espace client, créez un **enregistrement DNS de type A** :
   - nom : votre domaine ;
   - valeur : l'adresse IP du serveur.

   La prise en compte peut demander jusqu'à une heure.
3. **Un compte Brevo** (brevo.com, offre gratuite pour commencer) : les codes de connexion partent par e-mail. Vérifiez-y votre adresse d'expédition, par exemple `connexion@votre-domaine` (Senders, domains), et créez une clé d'API (SMTP & API > API Keys, elle commence par `xkeysib-`). Sans Brevo, vous pourrez quand même vous connecter comme administrateur et le régler plus tard dans la console.
4. Pour plus tard, dans la console : un **compte FedaPay** (clés « live »). Pour verser l'argent aux boutiques, aux livreurs et aux clients, demandez aussi l'activation des versements à support@fedapay.com.

## Installation, en trois étapes

**1. Envoyez le dossier `konect` sur le serveur**, par exemple dans `/opt/konect` :
- sous Windows, avec WinSCP ou FileZilla, en mode SFTP ;
- sur Mac ou Linux, avec `scp -r konect root@ADRESSE_IP:/opt/`.

**2. Connectez-vous au serveur** (PuTTY sous Windows, ou `ssh root@ADRESSE_IP`) et lancez :

```bash
cd /opt/konect
sudo bash deploy/installer.sh
```

Le script vous demande : le nom de domaine, l'adresse e-mail et le numéro du premier administrateur, puis la clé Brevo et l'adresse d'expédition (facultatives). Il propose aussi de construire l'application Android (répondez oui). Il fait ensuite le reste, en 5 à 15 minutes :
- installer Docker ;
- créer les secrets ;
- construire l'application Android et sa clé de signature ;
- démarrer la base, le serveur et le https (certificat gratuit Let's Encrypt, renouvelé tout seul) ;
- donner le rôle d'administrateur à votre numéro ;
- programmer une sauvegarde chaque nuit.

**3. Sur un ordinateur, ouvrez `https://votre-domaine/console`** et connectez-vous avec l'adresse e-mail de l'administrateur : le code y arrive (sans Brevo, l'installation vous indique la commande qui l'affiche). La console vous fait activer la **double vérification** : installez Google Authenticator (ou Microsoft Authenticator, 2FAS…) sur votre téléphone et scannez le code affiché.

## Réglages à faire dans la console

- **Réglages > Paiements FedaPay** :
  - environnement « Réel (live) », clé secrète et secret des notifications ;
  - déclarez chez FedaPay l'adresse des notifications affichée dans ce bloc.
- **Réglages > Tarif de livraison** : confirmez ou ajustez le tarif proposé. Sans tarif, aucune livraison ne peut se calculer.
- **Réglages > Commissions** : fixez les taux sur les ventes et sur les courses.
- **Réglages > Mentions légales** : raison sociale, forme, RCCM, IFU, adresse, téléphone, e-mail, directeur de la publication, hébergeur (le nom et l'adresse de votre fournisseur de VPS). Les pages légales les affichent ; tant qu'elles sont incomplètes, un avertissement y apparaît.
- **Réglages > Versements** : les frais FedaPay de votre contrat, en %, pour que la comptabilité les compte.
- **Équipe** : donnez leurs rôles aux autres membres (après leur première connexion à l'application).
- **Sécurité** : rendez la double vérification obligatoire pour toute l'équipe.

Sur les téléphones, ouvrez ensuite `https://votre-domaine/app/` :
- Android (Chrome) : touchez « Installer » ;
- iPhone (Safari) : Partager, puis « Sur l'écran d'accueil ».

L'icône KÓNÉCT apparaît avec les autres applications. Sur Android, vous pouvez aussi envoyer le lien `https://votre-domaine/android` (application à installer) ; pour Google Play, suivez `deploy/GOOGLE-PLAY.md`.

## Au quotidien

- **Sauvegardes** : chaque nuit à 3 h 15, la base, les fichiers, `deploy/.env` et la clé de l'application Android sont copiés dans `/opt/konect/deploy/sauvegardes` (14 jours gardés). Rapatriez régulièrement ce dossier sur votre ordinateur avec WinSCP ou FileZilla : une sauvegarde restée sur le serveur ne protège pas d'une panne du serveur.
- **Mise à jour** : remplacez les fichiers du dossier par la nouvelle version, sans toucher à `deploy/.env`, `deploy/android` ni `deploy/sauvegardes`, puis lancez `sudo bash deploy/mettre-a-jour.sh`. Une sauvegarde est faite avant, et la base est mise à jour avant le redémarrage.
- **Voir ce qui se passe** : `cd /opt/konect/deploy && sudo docker compose logs -f api`.
- **Application Android** : `sudo bash deploy/application-android.sh` la reconstruit (nécessaire seulement si le domaine change). Les mises à jour du site y arrivent toutes seules.
- **Secours** (console inaccessible) :
  - `sudo bash deploy/administrateur.sh ajouter adresse@e-mail admin` donne le rôle d'administrateur à un compte (créé s'il n'existe pas) ;
  - `sudo bash deploy/administrateur.sh email ancienne@adresse nouvelle@adresse` change l'adresse de connexion d'un compte ;
  - `sudo bash deploy/administrateur.sh reinitialiser adresse@e-mail` efface la double vérification de quelqu'un qui a perdu son téléphone.
- **Restaurer une sauvegarde de la base** (depuis `/opt/konect/deploy`) :
  `sudo docker compose exec -T db pg_restore -U konect -d konect --clean --if-exists < sauvegardes/base-AAAA-MM-JJ-HHMM.dump`

## Le fichier secret

`deploy/.env` contient les secrets du serveur et la clé Brevo. Il est créé par l'installation et lisible seulement par l'administrateur du serveur.
- Gardez-en une copie à l'abri (clé USB, coffre de mots de passe).
- Ne le partagez jamais.

Le perdre oblige à ressaisir les clés FedaPay et e-MECeF dans la console, et à refaire la double vérification.

Le dossier `deploy/android/` contient la clé de signature de l'application Android. Gardez-en aussi une copie : sans elle, les téléphones refuseront d'installer une nouvelle version par-dessus l'ancienne.

## Avant d'ouvrir au public

- Faites un dépôt réel de petit montant, une commande, une remise et un versement, pour valider tout le parcours.
- Portefeuille : faites confirmer par un juriste et par FedaPay que le portefeuille KÓNÉCT peut fonctionner sous leur couverture (règles de la BCEAO sur la monnaie électronique).
- Factures normalisées : chaque boutique concernée commence avec la plateforme « Test DGI » avant de passer en production.
- Pages légales : faites relire par un juriste les conditions d'utilisation, les conditions de vente et la politique de confidentialité (`web/cgu.html`, `web/cgv.html`, `web/confidentialite.html`), puis déclarez le traitement des données à l'APDP et inscrivez le numéro du récépissé dans la console.
