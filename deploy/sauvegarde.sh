#!/usr/bin/env bash
# Sauvegarde de la base de données et des fichiers (photos de produits, pièces des livreurs et boutiques)
# dans deploy/sauvegardes. Les sauvegardes de plus de 14 jours sont effacées.
# Copiez régulièrement ce dossier hors du serveur (sur votre ordinateur, par exemple).
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p sauvegardes
chmod 700 sauvegardes
d="$(date +%F-%H%M)"
docker compose exec -T db pg_dump -U konect -d konect --format=custom > "sauvegardes/base-$d.dump"
docker run --rm -v konect_storage:/fichiers:ro -v "$PWD/sauvegardes:/sortie" alpine tar czf "/sortie/fichiers-$d.tgz" -C /fichiers .
# Secrets du serveur et clé de l'application Android (sans elle, impossible de publier une mise à jour installable).
tar czf "sauvegardes/secrets-$d.tgz" .env $([ -d android ] && echo android)
chmod 600 sauvegardes/*
find sauvegardes -type f -mtime +14 -delete
echo "Sauvegarde $d terminée."
