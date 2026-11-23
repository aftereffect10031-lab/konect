#!/usr/bin/env bash
# Secours, depuis le serveur, quand la console n'est plus accessible :
#   sudo bash deploy/administrateur.sh ajouter 01XXXXXXXX [admin|finance|support|moderation]
#       donne un rôle d'équipe à un numéro (la personne se connecte ensuite avec ce numéro) ;
#   sudo bash deploy/administrateur.sh reinitialiser 01XXXXXXXX
#       efface la double vérification d'un membre qui a perdu son téléphone (il la réactivera à sa connexion).
# Chaque action reste inscrite au journal de la console pour « ajouter ».
set -euo pipefail
cd "$(dirname "$0")"
action="${1:-}"; phone="${2:-}"; role="${3:-admin}"
digits="${phone//[^0-9]/}"; digits="${digits#229}"
[[ "$digits" =~ ^01[0-9]{8}$ ]] || { echo "Numéro invalide : 10 chiffres commençant par 01." >&2; exit 1; }
case "$action" in
  ajouter) docker compose exec -T api node dist/db/grant-role.js "$digits" "$role" ;;
  reinitialiser)
    docker compose exec -T db psql -U konect -d konect -v ON_ERROR_STOP=1 -c \
      "delete from session_mfa where user_id = (select id from users where phone = '+229$digits'); delete from staff_mfa where user_id = (select id from users where phone = '+229$digits');"
    echo "Double vérification réinitialisée pour $phone." ;;
  *) echo "Usage : sudo bash deploy/administrateur.sh ajouter|reinitialiser 01XXXXXXXX [rôle]" >&2; exit 1 ;;
esac
