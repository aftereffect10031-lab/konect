#!/usr/bin/env bash
# Installation de KÓNÉCT sur un serveur Ubuntu ou Debian neuf.
# Envoyez le dossier du projet sur le serveur, puis, depuis ce dossier : sudo bash deploy/installer.sh
# Le script installe Docker, pose les questions utiles, crée les secrets, démarre tout avec https,
# donne le rôle d'administrateur au premier numéro et programme une sauvegarde chaque nuit.
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"
say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || fail "Lancez ce script avec sudo : sudo bash deploy/installer.sh"

say "1/7 Docker"
if ! command -v docker >/dev/null 2>&1; then
  apt-get update -qq
  apt-get install -y -qq ca-certificates curl openssl
  curl -fsSL https://get.docker.com | sh
fi
docker compose version >/dev/null 2>&1 || fail "Docker Compose est introuvable : installez le paquet docker-compose-plugin."
command -v openssl >/dev/null 2>&1 || apt-get install -y -qq openssl

say "2/7 Réglages"
if [ -f .env ]; then
  echo "Le fichier deploy/.env existe déjà : il est gardé tel quel."
else
  read -rp "Nom de domaine de KÓNÉCT (par exemple konect.bj) : " DOMAIN
  DOMAIN="${DOMAIN#https://}"; DOMAIN="${DOMAIN#http://}"; DOMAIN="${DOMAIN%%/*}"
  [[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || fail "Nom de domaine invalide : $DOMAIN"
  read -rp "Téléphone du premier administrateur (par exemple 01 97 12 34 56) : " ADMIN_PHONE
  digits="${ADMIN_PHONE//[^0-9]/}"; digits="${digits#229}"
  [[ "$digits" =~ ^01[0-9]{8}$ ]] || fail "Numéro invalide : 10 chiffres commençant par 01."
  read -rp "Adresse e-mail du premier administrateur (les codes de connexion y arrivent) : " ADMIN_EMAIL
  ADMIN_EMAIL="$(echo "$ADMIN_EMAIL" | tr '[:upper:]' '[:lower:]' | tr -d ' ')"
  [[ "$ADMIN_EMAIL" =~ ^[^@]+@[^@]+\.[^@]+$ ]] || fail "Adresse e-mail invalide."
  echo
  echo "Brevo envoie les codes de connexion par e-mail. Sans lui, seul l'administrateur peut se connecter"
  echo "(code lu dans le journal du serveur) ; vous pourrez le régler plus tard dans la console (Réglages > E-mails)."
  read -rsp "  Clé d'API Brevo (xkeysib-…, ne s'affiche pas ; Entrée pour plus tard) : " BREVO_KEY; echo
  MAIL_FROM=""
  if [ -n "$BREVO_KEY" ]; then
    read -rp "  Adresse d'expédition vérifiée chez Brevo (par exemple connexion@$DOMAIN) : " MAIL_FROM
    [[ "$MAIL_FROM" =~ ^[^@]+@[^@]+\.[^@]+$ ]] || fail "Adresse d'expédition invalide."
  fi
  secret() { openssl rand -hex 32; }
  umask 077
  cat > .env <<ENV
# Réglages de KÓNÉCT sur ce serveur. Fichier SECRET : ne le partagez pas ; gardez-en une copie à l'abri.
# Les clés FedaPay, le tarif et les commissions se règlent ensuite dans la console.
DOMAIN=$DOMAIN
KONECT_FIRST_ADMIN=$digits
KONECT_FIRST_ADMIN_EMAIL=$ADMIN_EMAIL
FIRST_ADMIN_EMAIL=$ADMIN_EMAIL
POSTGRES_PASSWORD=$(secret)
JWT_SECRET=$(secret)
OTP_PEPPER=$(secret)
SETTINGS_ENCRYPTION_KEY=$(secret)
# Envoi des codes de connexion par e-mail (Brevo). Vide : à régler dans la console.
BREVO_API_KEY=$BREVO_KEY
EMAIL_FROM=$MAIL_FROM
LOG_LEVEL=info
MARKETPLACE_REQUIRES_VERIFICATION=true
# Application Google Play (facultatif, voir GOOGLE-PLAY.md) : nom du paquet et empreinte SHA-256 de la clé de signature Play.
ANDROID_PACKAGE=
ANDROID_CERT_SHA256=
ENV
  umask 022
  echo "Réglages enregistrés dans deploy/.env (lisible par l'administrateur du serveur seulement)."
fi
set -a
# shellcheck disable=SC1091
. ./.env
set +a

say "3/7 Nom de domaine"
ip_public="$(curl -4 -fsS --max-time 8 https://api.ipify.org || true)"
ip_dns="$(getent ahostsv4 "$DOMAIN" | awk 'NR==1 {print $1}' || true)"
if [ -n "$ip_public" ] && [ "$ip_public" != "$ip_dns" ]; then
  echo "Attention : $DOMAIN pointe vers « ${ip_dns:-aucune adresse} », mais ce serveur a l'adresse $ip_public."
  echo "Chez le vendeur du domaine, créez un enregistrement A : $DOMAIN → $ip_public (il faut parfois attendre une heure)."
  echo "Sans cela, le certificat https ne peut pas être obtenu."
  read -rp "Continuer quand même ? (o/N) " go
  [[ "$go" =~ ^[oO] ]] || exit 1
else
  echo "$DOMAIN pointe bien vers ce serveur."
fi
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ufw allow 443/udp >/dev/null
  echo "Pare-feu : ports 80 et 443 ouverts."
fi

say "4/7 Application Android"
android_ok=0
if [ -f ../web/KONECT.apk ]; then
  echo "Application déjà construite (web/KONECT.apk). Pour la refaire : sudo ./application-android.sh"
  android_ok=1
else
  read -rp "Construire l'application Android à télécharger depuis https://$DOMAIN/android ? (O/n) " build_apk
  if [[ ! "$build_apk" =~ ^[nN] ]]; then
    if SANS_DOCKER=1 DOMAIN="$DOMAIN" bash ./application-android.sh; then android_ok=1; else echo "Application Android non construite : vous pourrez relancer sudo ./application-android.sh plus tard."; fi
  fi
fi

say "5/7 Construction et démarrage (quelques minutes la première fois)"
docker compose up -d --build

say "6/7 Vérification et premier administrateur"
up=0
for _ in $(seq 1 60); do
  if docker compose exec -T api wget -qO- http://127.0.0.1:3000/v1/health >/dev/null 2>&1; then up=1; break; fi
  sleep 3
done
if [ "$up" != 1 ]; then
  docker compose logs --tail 60 api migrate
  fail "Le serveur ne répond pas : voyez le journal ci-dessus."
fi
docker compose exec -T api node dist/db/grant-role.js "$KONECT_FIRST_ADMIN" admin "$KONECT_FIRST_ADMIN_EMAIL"

say "7/7 Sauvegarde chaque nuit"
chmod +x sauvegarde.sh mettre-a-jour.sh administrateur.sh application-android.sh
cat > /etc/cron.d/konect-sauvegarde <<CRON
# Sauvegarde de KÓNÉCT (base et fichiers) chaque nuit à 3 h 15, gardée 14 jours dans $DIR/sauvegardes
15 3 * * * root bash "$DIR/sauvegarde.sh" >> /var/log/konect-sauvegarde.log 2>&1
CRON
echo "Programmée chaque nuit à 3 h 15 (dossier deploy/sauvegardes)."

cat <<FIN

KÓNÉCT est en ligne :
  Page d'accueil   https://$DOMAIN
  Application      https://$DOMAIN/app/
  Console          https://$DOMAIN/console

À faire maintenant :
  1. Sur un ordinateur, ouvrez https://$DOMAIN/console et connectez-vous avec le $KONECT_FIRST_ADMIN :
     le code arrive à $KONECT_FIRST_ADMIN_EMAIL. Sans Brevo, lisez-le ici :
     cd $(pwd) && sudo docker compose logs api | grep -i 'premier administrateur'
     Activez la double vérification (application Google Authenticator ou équivalente).
  2. Dans la console, Réglages : clés FedaPay, tarif de livraison, taux de commission.
  3. Dans la console, Réglages > Mentions légales : raison sociale, adresse, contact, hébergeur.
  4. Sur les téléphones, ouvrez https://$DOMAIN/app/ puis « Installer » (Android, Chrome)
     ou Partager > « Sur l'écran d'accueil » (iPhone, Safari).$( [ "$android_ok" = 1 ] && printf '\n     Application Android : https://%s/android' "$DOMAIN")
  5. Copiez hors du serveur deploy/.env et deploy/android/ (clé de l'application Android).
Le certificat https est obtenu tout seul en une minute environ si le domaine pointe vers ce serveur.
FIN
