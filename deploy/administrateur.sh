#!/usr/bin/env bash
# Secours, depuis le serveur, quand la console n'est plus accessible :
#   sudo bash deploy/administrateur.sh ajouter adresse@e-mail [admin|finance|support|moderation]
#       donne un rôle d'équipe à un compte (créé s'il n'existe pas ; la personne se connecte ensuite avec cette adresse) ;
#   sudo bash deploy/administrateur.sh email ancienne@adresse nouvelle@adresse
#       change l'adresse de connexion d'un compte (personne qui a perdu l'accès à la sienne) ;
#   sudo bash deploy/administrateur.sh reinitialiser adresse@e-mail
#       efface la double vérification d'un membre qui a perdu son téléphone (il la réactivera à sa connexion).
# Chaque action est inscrite au journal de la console.
set -euo pipefail
cd "$(dirname "$0")"
action="${1:-}"
clean() { echo "${1:-}" | tr '[:upper:]' '[:lower:]' | tr -d ' '; }
check() { [[ "$1" =~ ^[^@\'[:space:]]+@[^@\'[:space:]]+\.[^@\'[:space:]]+$ ]] || { echo "Adresse e-mail invalide : $1" >&2; exit 1; }; }
sql() { docker compose exec -T db psql -U konect -d konect -v ON_ERROR_STOP=1 -c "$1"; }
case "$action" in
  ajouter)
    mail="$(clean "${2:-}")"; check "$mail"
    docker compose exec -T api node dist/db/grant-role.js "$mail" "${3:-admin}" ;;
  email)
    old="$(clean "${2:-}")"; new="$(clean "${3:-}")"; check "$old"; check "$new"
    sql "insert into audit_logs (action, target_type, target_id, reason, metadata) select 'user.email_changed', 'user', id::text, 'Changement depuis le serveur', jsonb_build_object('from', '$old', 'to', '$new') from users where email = '$old'; update users set email = '$new', updated_at = now() where email = '$old';"
    echo "Adresse de connexion changée : $old → $new." ;;
  reinitialiser)
    mail="$(clean "${2:-}")"; check "$mail"
    sql "delete from session_mfa where user_id = (select id from users where email = '$mail'); delete from staff_mfa where user_id = (select id from users where email = '$mail'); insert into audit_logs (action, target_type, target_id, reason) select 'mfa.reset', 'user', id::text, 'Réinitialisation depuis le serveur' from users where email = '$mail';"
    echo "Double vérification réinitialisée pour $mail." ;;
  *) echo "Usage : sudo bash deploy/administrateur.sh ajouter adresse@e-mail [rôle] | email ancienne@adresse nouvelle@adresse | reinitialiser adresse@e-mail" >&2; exit 1 ;;
esac
