#!/usr/bin/env bash
# Procura segredos no que está versionado. A chave "anon" do Supabase é pública por design e é permitida.
set -uo pipefail
cd "$(dirname "$0")/.."
fail=0
report() { echo "✗ $1"; fail=1; }
files=$(git ls-files | grep -v -E '^(scripts/check-secrets\.sh)$')
# chaves do Google (Gemini), Anthropic, OpenAI, GitHub, chaves privadas e tokens de dispositivo do RFN
if grep -n -E 'AIza[0-9A-Za-z_-]{35}|sk-ant-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{32,}|gh[pousr]_[A-Za-z0-9]{36}|-----BEGIN [A-Z ]*PRIVATE KEY-----|rfn_dev_[0-9a-f]{48}' $files; then report "possível chave de API/token no código"; fi
# JWTs do Supabase: só a role anon é aceita
for jwt in $(grep -h -o -E 'eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}' $files | sort -u); do
  payload=$(echo "$jwt" | cut -d. -f2 | tr '_-' '/+'); pad=$(( (4 - ${#payload} % 4) % 4 )); payload="$payload$(printf '=%.0s' $(seq 1 $pad))"
  role=$(echo "$payload" | base64 -d 2>/dev/null | grep -o '"role":"[a-z_]*"')
  [ "$role" = '"role":"anon"' ] || report "JWT com $role no código (só a chave anon pode)"
done
# a chave fixa antiga não pode voltar
if grep -n -E 'x-rfn-key|LEGACY_KEYS' supabase/functions -r; then report "chave fixa antiga de volta nas funções"; fi
[ $fail -eq 0 ] && echo "✓ nenhum segredo encontrado"
exit $fail
