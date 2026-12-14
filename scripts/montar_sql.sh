#!/usr/bin/env bash
# Junta as migrações (em ordem) + seed num arquivo único para colar no SQL Editor do Supabase.
# Uso: bash scripts/montar_sql.sh   (gera supabase/m14_plataforma_completo.sql)
set -euo pipefail
cd "$(dirname "$0")/.."
out=supabase/m14_plataforma_completo.sql
{
  echo "-- M14 Plataforma — SQL COMPLETO (gerado por scripts/montar_sql.sh; não edite à mão)."
  echo "set client_min_messages = warning;"
  echo "-- Cole tudo no SQL Editor de um projeto Supabase NOVO e clique em Run. Pode rodar de novo sem estragar nada."
  for f in supabase/migrations/*.sql supabase/seed.sql; do
    echo; echo "-- >>>>> $f"; cat "$f"
  done
} > "$out"
echo "ok: $out ($(wc -l < "$out") linhas)"
