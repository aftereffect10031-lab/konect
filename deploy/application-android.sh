#!/usr/bin/env bash
# Construit l'application Android de KÓNÉCT sur le serveur, pour votre domaine, et la publie à https://DOMAINE/android.
#
# L'application ouvre https://DOMAINE/app/ dans une fenêtre dédiée : chaque mise à jour du site y arrive sans
# reconstruire l'application. Reconstruisez-la seulement si le domaine change ou pour une nouvelle version d'Android.
#
# Usage (dans le dossier deploy/) :  sudo ./application-android.sh
# La clé de signature est créée au premier passage dans deploy/android/ : gardez-en une copie hors du serveur.
# Sans elle, les téléphones refuseront d'installer les mises à jour par-dessus l'application déjà installée.
set -euo pipefail
cd "$(dirname "$0")"
DEPLOY="$PWD"
ROOT="$(cd .. && pwd)"
SRC="$ROOT/android"
OUT="$ROOT/web/KONECT.apk"
KEYDIR="$DEPLOY/android"
KEYSTORE="$KEYDIR/konect.keystore"
PASSFILE="$KEYDIR/konect.pass"
ALIAS=konect

say() { printf '\n\033[1;35m▸ %s\033[0m\n' "$*"; }
die() { printf '\n\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

DOMAIN="${DOMAIN:-}"
if [[ -z "$DOMAIN" && -f .env ]]; then DOMAIN="$(grep -E '^DOMAIN=' .env | head -1 | cut -d= -f2- | tr -d '"' | tr -d "'")"; fi
[[ -n "$DOMAIN" ]] || die "Domaine inconnu : lancez d'abord ./installer.sh, ou DOMAIN=votre-domaine.bj ./application-android.sh"
[[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]] || die "Domaine invalide : $DOMAIN"
[[ -d "$SRC" ]] || die "Sources Android absentes ($SRC)"

# Outils : paquets Debian / Ubuntu (aucun téléchargement du SDK Google nécessaire).
JAR=/usr/lib/android-sdk/platforms/android-23/android.jar
need=()
command -v aapt >/dev/null || need+=(aapt)
command -v zipalign >/dev/null || need+=(zipalign)
command -v apksigner >/dev/null || need+=(apksigner)
command -v dalvik-exchange >/dev/null || need+=(dalvik-exchange)
[[ -f "$JAR" ]] || need+=(libandroid-23-java)
command -v javac >/dev/null || need+=(default-jdk-headless)
command -v keytool >/dev/null || need+=(default-jdk-headless)
if ((${#need[@]})); then
  say "Installation des outils de construction : ${need[*]}"
  [[ $EUID -eq 0 ]] || die "Lancez avec sudo pour installer les outils."
  apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends "${need[@]}" >/dev/null
fi

# Clé de signature : créée une seule fois, gardée sur le serveur (jamais dans le dépôt ni dans l'image Docker).
mkdir -p "$KEYDIR"
chmod 700 "$KEYDIR"
if [[ ! -f "$KEYSTORE" ]]; then
  say "Création de la clé de signature de l'application"
  umask 077
  openssl rand -hex 24 >"$PASSFILE"
  keytool -genkeypair -noprompt -keystore "$KEYSTORE" -storetype PKCS12 -alias "$ALIAS" -keyalg RSA -keysize 3072 -validity 10000 \
    -dname "CN=KONECT, O=KONECT, C=BJ" -storepass "$(cat "$PASSFILE")" -keypass "$(cat "$PASSFILE")" >/dev/null 2>&1
  umask 022
fi
PASS="$(cat "$PASSFILE")"

VERSION_CODE="$(date -u +%y%m%d%H)"
VERSION_NAME="1.0.$(date -u +%Y%m%d)"
B="$(mktemp -d)"
trap 'rm -rf "$B"' EXIT

say "Construction pour https://$DOMAIN/app/ (version $VERSION_NAME)"
cp -r "$SRC"/. "$B/"
sed -i "s/__VERSION_CODE__/$VERSION_CODE/; s/__VERSION_NAME__/$VERSION_NAME/" "$B/AndroidManifest.xml"
cat >"$B/res/values/config.xml" <<XML
<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_url" translatable="false">https://$DOMAIN/app/</string>
    <string name="app_version" translatable="false">$VERSION_NAME</string>
</resources>
XML
mkdir -p "$B/gen" "$B/obj"
aapt package -f -m -J "$B/gen" -M "$B/AndroidManifest.xml" -S "$B/res" -I "$JAR"
javac -nowarn -Xlint:-options -source 8 -target 8 -encoding UTF-8 -bootclasspath "$JAR" -d "$B/obj" $(find "$B/src" "$B/gen" -name '*.java')
dalvik-exchange --dex --output="$B/classes.dex" "$B/obj"
aapt package -f -M "$B/AndroidManifest.xml" -S "$B/res" -I "$JAR" -F "$B/app.unsigned.apk"
(cd "$B" && aapt add app.unsigned.apk classes.dex >/dev/null)
zipalign -f 4 "$B/app.unsigned.apk" "$B/app.aligned.apk"
apksigner sign --ks "$KEYSTORE" --ks-key-alias "$ALIAS" --ks-pass "pass:$PASS" --key-pass "pass:$PASS" --out "$B/KONECT.apk" "$B/app.aligned.apk"
apksigner verify "$B/KONECT.apk"
install -m 644 "$B/KONECT.apk" "$OUT"
FINGERPRINT="$(keytool -list -keystore "$KEYSTORE" -storepass "$PASS" -alias "$ALIAS" -v 2>/dev/null | grep -m1 'SHA256:' | awk '{print $2}')"

# L'application web est copiée dans l'image Docker : on la reconstruit pour y ajouter le fichier.
if [[ "${SANS_DOCKER:-}" != "1" ]] && command -v docker >/dev/null && [[ -f docker-compose.yml ]]; then
  say "Publication sur le serveur"
  docker compose up -d --build api >/dev/null
fi

cat <<TXT

  Application Android prête : $(du -h "$OUT" | cut -f1)
  Téléchargement :   https://$DOMAIN/android
  Empreinte SHA-256 de la clé : $FINGERPRINT

  Sauvegardez hors du serveur le dossier deploy/android/ (clé et mot de passe).
  Sur le téléphone : ouvrir le lien, puis autoriser l'installation depuis le navigateur quand Android le demande.
TXT
