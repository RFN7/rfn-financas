#!/usr/bin/env bash
# Publica as edge functions a partir do repositório (fonte da verdade).
# Uso: scripts/deploy-functions.sh [nome...]   (sem nome = todas)
# Requer: supabase CLI logado (supabase login). Segredos ficam no Supabase, nunca aqui.
set -euo pipefail
cd "$(dirname "$0")/.."
PROJECT=lckyrmhlrvuprkbqapez
FNS=("$@"); [ ${#FNS[@]} -eq 0 ] && FNS=(analyze quickadd btgingest avisos mktingest assistente pluggy)
for f in "${FNS[@]}"; do
  echo "→ publicando $f"
  supabase functions deploy "$f" --project-ref "$PROJECT" --no-verify-jwt
done
