#!/usr/bin/env bash
# Mise à jour de KÓNÉCT : remplacez le code par la nouvelle version (en gardant deploy/.env et deploy/sauvegardes),
# puis, depuis le dossier du projet : sudo bash deploy/mettre-a-jour.sh
# Une sauvegarde est faite d'abord ; les migrations de la base s'appliquent avant le redémarrage.
set -euo pipefail
cd "$(dirname "$0")"
[ -f .env ] || { echo "deploy/.env introuvable : lancez d'abord installer.sh." >&2; exit 1; }
bash sauvegarde.sh
docker compose up -d --build
docker image prune -f >/dev/null
echo "Mise à jour terminée."
