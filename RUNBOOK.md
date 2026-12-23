# RUNBOOK — o que fazer quando algo quebra

Painel do Supabase: https://supabase.com/dashboard/project/lckyrmhlrvuprkbqapez

## 1. "Não consigo entrar" (login)
- O link do e-mail vale **uma vez** e por pouco tempo; use sempre o **e-mail mais recente**.
- O plano grátis limita os e-mails de login (poucos por hora). Erro "rate limit": esperar ~1 h.
- Se o link levar a uma página 404, ver **Auth → URL Configuration**: Site URL = `https://rfn7.github.io/rfn-financas/painel.html` e Redirect URL `https://rfn7.github.io/rfn-financas/**`.
- No iPhone, o ícone deve abrir no **Safari** (não como "App Web"), onde a sessão fica guardada.

## 2. "Sumiu um lançamento" / cofre estragado
Toda alteração do `ledger` guarda o estado anterior em `ledger_history`.
```sql
-- últimas versões do cofre Pessoal
select hist_id, changed_at, op, jsonb_array_length(data->'entries') as lancamentos
from ledger_history where ledger_id = 'rfn7-pessoal-Zx91Kd4mQ8v7'
order by changed_at desc limit 20;
```
Para restaurar, copiar o `data` da versão escolhida para o `ledger` (a restauração também fica no histórico). Fazer pelo SQL Editor do Supabase, conferindo antes.

## 3. Lançamentos do BTG pararam
1. Abrir https://script.google.com → projeto "Projeto sem título" (Automação BTG → App) → **Execuções**.
2. Erro 401/403: o token foi revogado ou está errado. Gerar um novo (seção 4) e colocar em **Configurações do projeto → Propriedades do script → `RFN_DEVICE_TOKEN`**.
3. Os e-mails só ganham a etiqueta "RFN-lançado" quando a gravação dá certo, então nada se perde: na próxima execução eles entram.

## 4. Criar ou revogar um token de dispositivo
- Gerar: `openssl rand -hex 24` e prefixar com `rfn_dev_`. Gravar **só o hash**:
```sql
insert into device_tokens (user_id, label, token_hash, scopes)
select id, 'Nome do dispositivo', encode(extensions.digest('<TOKEN>', 'sha256'), 'hex'), array['quickadd:pessoal']
from auth.users where email = '<email do dono>';
```
- Revogar: `update device_tokens set revoked_at = now() where label = '...';`
- Escopos: `<função>:<cofre>` ou `<função>:*` (ex.: `btgingest:pessoal`).

## 5. Trocar a chave do Gemini
1. Criar a nova em https://aistudio.google.com/api-keys.
2. Supabase → Edge Functions → Secrets → substituir `GEMINI_API_KEY` (as funções passam a usar sozinhas).
3. Testar a leitura de fatura no painel; depois apagar a chave antiga no AI Studio.

## 6. Uma publicação quebrou o site
- Páginas: no GitHub, abrir o pull request do problema → **Revert** → merge. O Pages volta em ~1 min.
- Função: `git checkout <commit-bom> -- supabase/functions/<nome>` e `scripts/deploy-functions.sh <nome>`.

## 7. Checagem de segurança rápida
```bash
# deve responder [] (lista vazia): ninguém lê o banco sem login
curl -s "https://lckyrmhlrvuprkbqapez.supabase.co/rest/v1/ledger?select=id" \
  -H "apikey: <anon key de rfn-auth.js>" -H "Authorization: Bearer <anon key>"
```

## 8. Patrimônio: gráfico de evolução não atualiza
A foto diária é o job `rfn-patrimonio-diario` do `pg_cron`. No SQL Editor do Supabase:
```sql
select jobname, schedule, active from cron.job;
select status, return_message, start_time from cron.job_run_details order by start_time desc limit 5;
select fin.registrar_patrimonio();   -- roda a foto na hora
```

## 9. Avisos por e-mail não chegam
1. Painel › Ferramentas › Contas a vencer › Avisos por e-mail: o cofre está com "Avisar neste cofre" ligado? "Ver prévia de hoje" mostra itens?
2. Apps Script "Projeto sem título" › Acionadores: existe `rfnAvisosDiario` diário (8h)? › Execuções: houve erro?
3. Propriedade do script `RFN_AVISOS_TOKEN` (valor no Chaves do Mac: "RFN token Apps Script Avisos"). Token revogado/errado dá HTTP 401 na execução.
4. Cada item sai uma vez por mês (`fin.avisos_enviados`). Para reenviar um aviso, apague a linha dele no SQL Editor.

## 10. Indicadores desatualizados ou com aviso de falha
A coleta é o job `rfn-mercado-bcb` (7h e 19h). No SQL Editor:
```sql
select feito_em, serie, ok, linhas, http_status, erro from mkt.coletas order by feito_em desc limit 14;
select mkt.coletar_bcb();                       -- coleta na hora
select mkt.coletar_bcb(current_date - 400);     -- recarrega ~13 meses
```
HTTP 404 "Value(s) not found" numa série mensal é normal só se o período pedido não tiver dado novo; a coleta seguinte pega. Fora do ar do Banco Central: o painel mostra a data do último dado e o aviso, nunca um número inventado.

## 11. Tesouro Direto desatualizado
A coleta é o workflow **Coleta Tesouro Direto** (Actions do GitHub, dias úteis 08h15 e 19h15).
- Rodar na hora: Actions › Coleta Tesouro Direto › Run workflow (campo `dias`: 10; 400 recarrega ~13 meses).
- "cabeçalho do arquivo mudou": o Tesouro alterou o formato do CSV; ajustar `scripts/tesouro_coleta.py`.
- 401/403 da `mktingest`: o token foi revogado ou trocado; gerar outro, gravar o hash em `device_tokens` (escopo `mktingest:*`) e atualizar o Secret `RFN_MKT_TOKEN`.
- Conferir no SQL: `select data, count(*) from mkt.tesouro group by 1 order by 1 desc limit 5;`

## 12. Cotações da B3 desatualizadas
A coleta é o workflow **Coleta B3** (dias úteis 20h30 e 08h). O arquivo do dia costuma sair à noite; antes disso a B3 responde 404 e o dia é pulado.
- Rodar na hora: Actions › Coleta B3 › Run workflow (`dias`: 7; 45 recarrega ~1 mês).
- "arquivo sem o cabeçalho COTAHIST": a B3 mudou o arquivo ou o endereço; conferir `scripts/b3_coleta.py`.
- Conferir no SQL: `select data, count(*) from mkt.b3_cotacoes group by 1 order by 1 desc limit 5;`

## 13. Fundamentos (P/L, ROE...) estranhos ou faltando
A coleta é o workflow **Coleta CVM (fundamentos)** (segundas 09h). Ela roda os testes antes de enviar; se um teste falhar, nada é enviado.
- Rodar na hora: Actions › Coleta CVM (fundamentos) › Run workflow.
- P/L e P/VP aparecem como "não conferido": a quantidade de ações da CVM não fechou com o preço (P/VP fora de 0,1 a 50). Conferir no SQL:
  `select nome, acoes_informadas, acoes, acoes_conferidas, pl_controladora from mkt.fundamentos where nome ilike '%empresa%' order by dt_refer desc;`
- Margem e dívida vazias em banco/seguradora são esperadas (outro modelo de balanço).
- Nova empresa sem fundamentos: ela precisa de DFP entregue e de código no FCA (`select * from mkt.cvm_tickers where ticker = 'XXXX3';`).

## 14. Alerta de mercado não chegou (ou chegou repetido)
- O alerta só vai no e-mail das 8h se o cofre tiver **Avisar neste cofre** e **Alertas de mercado** ligados (Contas a vencer › Avisos) e o Apps Script estiver com a versão atual de `docs/apps-script/avisos.gs`.
- Ver o estado de cada regra: Watchlist › Alertas ("atendida agora", "aguardando", "desligado").
- Dado velho não dispara: se a coleta da B3/Tesouro parou, ver §11 e §12.
- O que já foi enviado:
  `select a.tipo, a.ticker, d.ref, d.texto, d.disparado_em from fin.alertas_disparos d join fin.alertas a on a.id = d.alerta_id order by d.disparado_em desc limit 20;`
- Repetido não deve acontecer (`unique(alerta_id, ref)`); preço-alvo e taxa se desligam depois de avisar.

## 15. "Coleta com problema" em Indicadores ou no e-mail
- Indicadores › bloco **Coletas automáticas** mostra cada fonte: ✅ ok, ⚠️ última tentativa falhou, ⚠️ atrasada (não rodou no prazo) ou ainda não rodou.
- O mesmo aviso vai no e-mail das 8h todo dia até a coleta voltar; não precisa fazer nada para "limpar".
- Onde olhar, por fonte:
  - Juros e inflação (Banco Central): §10 (roda no banco, `pg_cron`).
  - Tesouro, B3 e CVM: aba **Actions** do GitHub (workflows `tesouro.yml`, `b3.yml`, `cvm.yml`); dá para rodar na mão com **Run workflow**. O GitHub desliga agendamentos de repositório sem commits há 60 dias: se estiver desligado, reativar na mesma aba.
- Estado atual direto no banco: `select jsonb_pretty(fin.coletas_saude());` e as últimas tentativas: `select fonte, feito_em, ok, linhas, erro from mkt.coletas order by id desc limit 20;`
- Enquanto a fonte estiver parada, os números dela ficam na última data mostrada (nunca inventados) e alertas de mercado com dado velho não disparam.

## 16. Claude Code não enxerga os dados do RFN (MCP)
- Conferir: `claude mcp get rfn-financas` deve dizer **Connected**. Se não: `~/.local/bin/rfn-mcp-headers >/dev/null && echo ok` (o Chaveiro precisa ter o item `RFN token MCP`; o Mac pode pedir para liberar).
- 401 "invalido ou revogado": o token foi revogado ou apagado. Gerar outro (§4, prefixo `rfn_mcp_`, escopo `mcp:*`), guardar com `security add-generic-password -U -a rfn -s "RFN token MCP" -w '<TOKEN>'` e gravar só o hash.
- **Vazou ou perdeu o Mac:** `update device_tokens set revoked_at = now() where label = 'Claude Code MCP (somente leitura)';` (o acesso para na hora). O MCP só lê: não grava, não move dinheiro e não chama IA.
- Tirar do Claude Code: `claude mcp remove rfn-financas -s user`.

## 17. Avaliar a IA depois de mudar modelo ou instruções
- Parte A (grátis) roda sozinha no CI: passo "Avaliação da IA com casos fictícios (meta 100%)". Se falhar, o PR não entra; rodar local com `deno test supabase/functions/_shared/avaliacao_test.ts`.
- Parte B (IA de verdade, ~R$ 0,10): no painel logado, console → `RFN.fetch(SB+'/functions/v1/assistente',{method:'POST',headers:{'content-type':'application/json'},body:'{"action":"avaliacao"}'}).then(r=>r.json())`. Só o dono, 1 vez a cada 10 min. Histórico: `{"action":"avaliacoes"}`.
- Nota abaixo de 100% em fidelidade, citação, indisponível ou recomendação: não publicar a mudança; ver `detalhes` da rodada; considerar subir o modelo.
