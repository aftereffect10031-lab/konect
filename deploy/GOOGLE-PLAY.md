# KÓNÉCT sur les téléphones Android

Trois façons de mettre KÓNÉCT sur un téléphone Android. Vous pouvez commencer par la première et ajouter les autres plus tard.

| | Installation | Notifications sur le téléphone | Ce qu'il faut |
|---|---|---|---|
| **1. Depuis Chrome** | `https://votre-domaine/app/` puis « Installer » | Oui | Rien : c'est prêt dès la mise en ligne |
| **2. Fichier Android (APK)** | `https://votre-domaine/android` | Non (limite d'Android pour ce type d'application) | `sudo ./application-android.sh` sur le serveur |
| **3. Google Play** | Recherche « KÓNÉCT » sur Google Play | Oui | Un compte développeur Google Play et une heure sur un ordinateur |

## 2. Le fichier Android (APK)

Construit sur votre serveur par `deploy/application-android.sh` (l'installation le propose). L'application ouvre `https://votre-domaine/app/` dans sa propre fenêtre : les mises à jour du site y arrivent sans rien refaire.

- Pour la distribuer : envoyez le lien `https://votre-domaine/android` (WhatsApp, SMS, affiche avec QR code). Sur le téléphone, Android demande d'autoriser l'installation depuis le navigateur : c'est normal pour une application hors Google Play.
- **La clé de signature** est dans `deploy/android/` sur le serveur (elle est aussi dans les sauvegardes `secrets-…`). Gardez-en une copie hors du serveur : sans elle, une nouvelle version ne s'installera pas par-dessus l'ancienne, il faudrait désinstaller.
- **À prévoir pour 2027** : Google annonce que, partout dans le monde, les applications installées sur les téléphones Android certifiés devront être enregistrées par un développeur dont l'identité est vérifiée, y compris hors Google Play. Créez un compte sur la Console développeur Android (ou utilisez votre compte Google Play) et enregistrez-y le nom de paquet `bj.konect.app` avec la clé de `deploy/android/`. Suivez le calendrier sur developer.android.com/developer-verification.

## 3. Google Play

La version Google Play est une « Trusted Web Activity » : la même application web, affichée par Chrome sans barre d'adresse, avec les notifications. Elle se fabrique sur un ordinateur (Windows, Mac ou Linux) avec l'outil gratuit Bubblewrap de Google.

### Avant de commencer

1. **Compte développeur Google Play** sur play.google.com/console : 25 USD une seule fois, vérification d'identité (quelques jours).
   - Compte **organisation** (votre société) : il faut un numéro **D-U-N-S**, gratuit chez Dun & Bradstreet, qui peut demander jusqu'à 30 jours.
   - Compte **personnel** créé récemment : Google exige un **test fermé avec au moins 12 testeurs pendant 14 jours d'affilée** avant la publication. Prévoyez 12 personnes (livreurs, vendeurs, proches) avec un téléphone Android.
2. KÓNÉCT doit déjà être en ligne sur votre domaine, avec les **mentions légales remplies** dans la console (Réglages > Mentions légales).

### Fabriquer l'application

Sur l'ordinateur, installez Node.js (nodejs.org), puis dans un terminal :

```bash
npx @bubblewrap/cli init --manifest https://votre-domaine/app/manifest.webmanifest
```

Bubblewrap installe lui-même Java et les outils Android, puis pose des questions. Répondez :
- **Application ID (nom du paquet)** : `bj.konect.play` (différent de l'APK `bj.konect.app`, pour que les deux puissent coexister) ;
- **Domaine** : votre domaine ; **chemin de départ** : `/app/` ;
- **Clé de signature** : laissez Bubblewrap en créer une, notez ses mots de passe et **sauvegardez le fichier `.keystore`**.

Google Play exige aujourd'hui que les nouvelles applications ciblent **Android 16 (niveau d'API 36)**. Ouvrez `app/build.gradle` dans le dossier créé : si `targetSdkVersion` vaut moins de 36, mettez 36 (et `compileSdkVersion` 36). Puis :

```bash
npx @bubblewrap/cli build
```

Vous obtenez `app-release-bundle.aab` (pour Google Play) et `app-release-signed.apk` (pour essayer sur un téléphone).

### Relier l'application à votre domaine

Sans ce lien, l'application s'ouvre avec une barre d'adresse en haut.
1. Dans Play Console, après le premier envoi : **Tester et publier > Intégrité de l'application > Signature d'application**. Copiez l'empreinte **SHA-256** du « certificat de clé de signature d'application ».
2. Copiez aussi l'empreinte de votre clé d'envoi : `npx @bubblewrap/cli fingerprint list`.
3. Sur le serveur, dans `deploy/.env` :
   ```
   ANDROID_PACKAGE=bj.konect.play
   ANDROID_CERT_SHA256=EMPREINTE_PLAY,EMPREINTE_ENVOI
   ```
4. Puis `cd /opt/konect/deploy && sudo docker compose up -d api`. Vérifiez que `https://votre-domaine/.well-known/assetlinks.json` affiche bien le paquet et les empreintes.

### La fiche Google Play

Play Console demande, entre autres :
- **Politique de confidentialité** : `https://votre-domaine/confidentialite`
- **Suppression du compte** (section Sécurité des données) : `https://votre-domaine/suppression-compte` ; la suppression se fait aussi dans l'application (Compte > Supprimer mon compte).
- **Sécurité des données** : données collectées : numéro de téléphone, adresse e-mail, nom, adresses, position précise (livreurs pendant les courses, adresse du client), photos (produits, pièces des livreurs et boutiques), historique des achats et des paiements. Partagées avec : FedaPay (paiements), Brevo (e-mails de connexion), la DGI (factures normalisées). Chiffrées pendant le transfert : oui. Suppression possible : oui.
- **Public cible** : 18 ans et plus. **Classification du contenu** : questionnaire à remplir.
- Captures d'écran du téléphone, icône 512 × 512 (dans `web/icons/`), courte description.

Envoyez le fichier `.aab` en **test fermé**, invitez vos testeurs, puis demandez l'accès à la production quand Play Console le propose.
