#!/usr/bin/env bash
# Secours, depuis le serveur, quand la console n'est plus accessible :
#   sudo bash deploy/administrateur.sh ajouter 01XXXXXXXX [admin|finance|support|moderation] [adresse@e-mail]
#       donne un rôle d'équipe à un numéro (la personne se connecte ensuite avec ce numéro ; le code arrive à son
#       adresse e-mail, à donner ici si le compte n'en a pas encore) ;
#   sudo bash deploy/administrateur.sh email 01XXXXXXXX nouvelle@adresse
#       change l'adresse où arrivent les codes de connexion (personne qui a perdu l'accès à la sienne) ;
#   sudo bash deploy/administrateur.sh reinitialiser 01XXXXXXXX
#       efface la double vérification d'un membre qui a perdu son téléphone (il la réactivera à sa connexion).
# Chaque action reste inscrite au journal de la console pour « ajouter ».
set -euo pipefail
cd "$(dirname "$0")"
action="${1:-}"; phone="${2:-}"; role="${3:-admin}"; mail="${4:-}"
digits="${phone//[^0-9]/}"; digits="${digits#229}"
[[ "$digits" =~ ^01[0-9]{8}$ ]] || { echo "Numéro invalide : 10 chiffres commençant par 01." >&2; exit 1; }
case "$action" in
  ajouter) docker compose exec -T api node dist/db/grant-role.js "$digits" "$role" ${mail:+"$mail"} ;;
  email)
    new="$(echo "${3:-}" | tr '[:upper:]' '[:lower:]' | tr -d ' ')"
    [[ "$new" =~ ^[^@\']+@[^@\']+\.[^@\']+$ ]] || { echo "Adresse e-mail invalide." >&2; exit 1; }
    docker compose exec -T db psql -U konect -d konect -v ON_ERROR_STOP=1 -c \
      "update users set email = '$new', updated_at = now() where phone = '+229$digits'; insert into audit_logs (action, target_type, target_id, reason, metadata) select 'user.email_changed', 'user', id::text, 'Changement depuis le serveur', jsonb_build_object('to', '$new') from users where phone = '+229$digits';"
    echo "Adresse e-mail de $phone : $new." ;;
  reinitialiser)
    docker compose exec -T db psql -U konect -d konect -v ON_ERROR_STOP=1 -c \
      "delete from session_mfa where user_id = (select id from users where phone = '+229$digits'); delete from staff_mfa where user_id = (select id from users where phone = '+229$digits');"
    echo "Double vérification réinitialisée pour $phone." ;;
  *) echo "Usage : sudo bash deploy/administrateur.sh ajouter 01XXXXXXXX [rôle] [e-mail] | email 01XXXXXXXX adresse | reinitialiser 01XXXXXXXX" >&2; exit 1 ;;
esac
