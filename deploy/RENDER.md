# Mettre KÓNÉCT en ligne avec GitHub et Render

Render fabrique et fait tourner KÓNÉCT à partir de votre dépôt GitHub. Un seul **service web** fait tout : il sert la page d'accueil, l'application, la console **et** l'API. Il lui faut une **base PostgreSQL** à côté. Le fichier `render.yaml` crée les deux d'un coup.

> **Important.** Les pages (`accueil.html`, `index.html`, `console.html`…) ne fonctionnent pas seules : en « Static Site » Render, sur GitHub Pages ou ouvertes depuis l'ordinateur, elles n'ont pas de serveur à qui parler et affichent « Pas de connexion au serveur ». Il faut ouvrir l'adresse du **service web** Render (`https://….onrender.com/console`).

## 1. Le dépôt GitHub

Mettez dans le dépôt le contenu du ZIP, tel quel. Deux façons fonctionnent :
- tout le dossier `KONECT` (avec `LISEZMOI.md`, `A-FAIRE.md` et le dossier `konect/`) : le `render.yaml` à la racine pointe vers `konect/` ;
- ou seulement le contenu du dossier `konect` : il contient son propre `render.yaml`.

Ne mettez **jamais** dans GitHub de fichier `.env`, de mot de passe ni le dossier `deploy/android/` (clé de l'application Android).

## 2. Créer les services sur Render

1. Si vous avez déjà créé des services à la main (Static Site, Web Service sans base), supprimez-les : ils ne sont pas réglés pour KÓNÉCT.
2. Render > **New** > **Blueprint** > choisissez votre dépôt. Render lit `render.yaml` et affiche ce qu'il va créer : la base `konect-db` et le service `konect`.
3. Il vous demande quelques valeurs :
   - **FIRST_ADMIN_EMAIL** : votre adresse e-mail. Ce compte devient administrateur au premier démarrage ; c'est avec elle que vous vous connectez. **FIRST_ADMIN_PHONE** (facultatif) : votre numéro, ex. `0197123456`.
   - **BREVO_API_KEY** et **EMAIL_FROM** : la clé d'API Brevo et l'adresse d'expédition vérifiée chez Brevo, pour envoyer les codes de connexion par e-mail. Laissez vide si vous ne les avez pas encore (voir l'étape 4), ou si vous passez par un serveur SMTP comme Mailtrap (voir plus bas).
4. Validez. Render fabrique le serveur (5 à 10 minutes la première fois), prépare la base, puis démarre. Suivez l'avancement dans l'onglet **Logs** du service `konect` : la ligne `Nest application successfully started` veut dire que c'est prêt.

Les secrets (`JWT_SECRET`, `OTP_PEPPER`, `SETTINGS_ENCRYPTION_KEY`) sont créés par Render. Les photos et les pièces sont gardées dans la base, car le disque d'un service Render s'efface à chaque redémarrage.

**Offres.** `render.yaml` choisit des offres payantes (service « Starter », base « Basic »), toujours allumées. Pour un simple essai, vous pouvez choisir « Free » aux deux, en sachant que :
- le service gratuit s'endort après 15 minutes sans visite et met environ une minute à se réveiller, et les tâches de fond (factures, attribution des courses, relecture des dépôts) s'arrêtent pendant qu'il dort ;
- la base gratuite expire au bout de 30 jours, et ses données sont ensuite effacées si vous ne passez pas à une offre payante.

## 3. Ouvrir KÓNÉCT

Votre adresse est affichée en haut du service `konect` sur Render, par exemple `https://konect-xxxx.onrender.com`.

| Adresse | Ce qu'on y trouve |
|---|---|
| `https://konect-xxxx.onrender.com` | Page d'accueil |
| `https://konect-xxxx.onrender.com/app/` | Application |
| `https://konect-xxxx.onrender.com/console` | Console d'administration |
| `https://konect-xxxx.onrender.com/v1/health` | Doit afficher `"status":"ok"` : le serveur et la base fonctionnent |

## 4. Première connexion à la console

On s'inscrit et on se connecte avec son **adresse e-mail** : un code y arrive, il suffit de le saisir (pas de mot de passe). Le compte est créé au premier code validé ; l'application demande ensuite le nom, le **numéro de téléphone** (Mobile Money, livraisons) et le profil (client, vendeur ou livreur).

- **Avec Brevo** : vous recevez le code dans votre boîte e-mail (regardez aussi les courriers indésirables).
- **Sans Brevo pour l'instant** : demandez le code dans la console, puis ouvrez Render > service `konect` > **Logs** : la ligne « E-mail non configuré : message pour le premier administrateur … » vous donne le code. Seul le premier administrateur peut se connecter ainsi ; les autres doivent attendre que les e-mails soient réglés. Réglez-les ensuite dans la console : **Réglages > E-mails**.

**Mailtrap (SMTP) au lieu de Brevo** : dans Render > service `konect` > **Environment**, ajoutez

| Key | Value |
|---|---|
| `SMTP_HOST` | `live.smtp.mailtrap.io` |
| `SMTP_PORT` | `2525` (l'offre gratuite de Render bloque 25, 465 et 587) |
| `SMTP_USER` | `api` |
| `SMTP_PASSWORD` | votre jeton d'API Mailtrap (page **Sending Setup**, rubrique API/SMTP, choisissez votre domaine : identifiants SMTP) |
| `EMAIL_FROM` | une adresse de votre domaine vérifié chez Mailtrap, ex. `connexion@votre-domaine` |

puis **Save, rebuild, and deploy**. Laissez `BREVO_API_KEY` vide : s'il est rempli, Brevo passe en premier. Mailtrap n'envoie qu'au nom d'un domaine vérifié (il faut ajouter ses enregistrements DNS chez le fournisseur du domaine) ; son domaine de démonstration n'écrit qu'au titulaire du compte. Le serveur `sandbox.smtp.mailtrap.io` ne remet rien : c'est une boîte d'essai.

**Brevo en bref** : compte gratuit sur brevo.com ; dans **Senders, domains & dedicated IPs**, ajoutez et vérifiez votre adresse d'expédition (idéalement votre domaine, pour moins finir dans les indésirables) ; dans **SMTP & API > API Keys**, créez une clé (elle commence par `xkeysib-`).

La console vous fait ensuite activer la double vérification (Google Authenticator ou équivalent). Puis faites les réglages décrits dans `A-FAIRE.md` : FedaPay, tarif, commissions, mentions légales, sécurité.

## 5. Votre propre nom de domaine (facultatif)

1. Render > service `konect` > **Settings** > **Custom Domains** : ajoutez votre domaine et suivez les instructions DNS. Render fournit le certificat https.
2. Dans **Environment**, ajoutez `PUBLIC_API_URL` = `https://votre-domaine`, puis enregistrez (le service redémarre).
3. Déclarez chez FedaPay l'adresse de notification affichée dans la console (Réglages > Paiements FedaPay).

## 6. Mises à jour

Envoyez la nouvelle version sur GitHub : Render la reconstruit et la met en ligne tout seul. La base est mise à jour au démarrage.

## 7. Sauvegardes

Les bases payantes de Render ont des sauvegardes automatiques (onglet **Backups** de la base). Exportez aussi de temps en temps une copie sur votre ordinateur : base `konect-db` > **Connect** > « External Database URL », puis `pg_dump -Fc "URL" > konect.dump`.

## 8. Application Android

Sur Render, le script `application-android.sh` ne peut pas tourner. Deux possibilités :
- l'application installée depuis Chrome (`/app/`, puis « Installer ») fonctionne sans rien faire, avec les notifications ;
- pour le fichier `KONECT.apk`, il doit être fabriqué une fois pour votre adresse sur un ordinateur ou un serveur Linux (Ubuntu) avec `DOMAIN=votre-adresse SANS_DOCKER=1 bash deploy/application-android.sh`. Posez ensuite le fichier `web/KONECT.apk` dans le dépôt GitHub : il sera téléchargeable à `/android`. Gardez la clé `deploy/android/` hors de GitHub.

## En cas de problème

| Ce que vous voyez | Ce qu'il faut faire |
|---|---|
| « Pas de connexion au serveur » | Vous n'êtes pas sur l'adresse du service web Render, ou il démarre (attendez une minute). Ouvrez `https://….onrender.com/v1/health`. |
| « Cette page n'est pas servie par le serveur KÓNÉCT » | Vous êtes sur un site statique (Static Site, GitHub Pages). Utilisez l'adresse du service web `konect`. |
| `/v1/health` ne répond pas | Regardez **Logs** : une ligne « Configuration invalide » dit quel réglage manque. |
| « Erreur interne. Réessayez plus tard. » | Regardez **Logs**. Une ligne « Le dossier drizzle/ est ancien » ou « Fichiers manquants dans drizzle/ » : renvoyez le dossier `drizzle/` complet (avec `drizzle/meta/`) sur GitHub. Sinon, copiez les lignes rouges (ERROR) et transmettez-les. |
| « Le déploiement a échoué » après un envoi sur GitHub | **Logs** du déploiement : le serveur dit ce qui manque (un réglage, ou des fichiers de `drizzle/`). Tant que c'est le cas, Render garde la version précédente en ligne. |
| « L'envoi des e-mails n'est pas encore configuré » | Ni Brevo ni SMTP n'est renseigné : seul le premier administrateur peut se connecter (code dans Logs). |
| « L'envoi de l'e-mail a échoué » (SMTP) | **Logs** dit pourquoi : « injoignable » (mettez `SMTP_PORT=2525`), « identifiant ou mot de passe refusé » (vérifiez `SMTP_USER=api` et le jeton), sinon l'adresse `EMAIL_FROM` n'est pas sur un domaine vérifié. |
| Le code n'arrive pas | Regardez les courriers indésirables ; dans Brevo, vérifiez l'adresse d'expédition et **Transactional > Logs**. La console peut envoyer un e-mail de test (Réglages > E-mails). |
| Quelqu'un n'a plus accès à son e-mail | Console > Comptes > « E-mail » : changez l'adresse de son compte après avoir vérifié son identité. |
| Le déploiement échoue pendant la fabrication | Vérifiez que `Dockerfile`, `package.json`, `package-lock.json`, `src/`, `web/` et `drizzle/` sont bien dans le dépôt. |
