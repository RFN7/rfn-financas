# CLAUDE.md — RFN Finanças: documentação completa e regras de trabalho

Atualizado em 23/12/2026 (Fases 0–5 concluídas; relatório da Fase 5 em `docs/fase5/relatorio.md`). Este arquivo é o ponto de partida para qualquer pessoa ou IA que vá mexer no projeto: **o que existe, como funciona, como mudar sem quebrar** e o que vem depois. Detalhes extras: [DOCS.md](DOCS.md) (técnico), [RUNBOOK.md](RUNBOOK.md) (o que fazer quando quebra), [README.md](README.md) (uso), `docs/adr/` (decisões), `docs/fase5/plano.md` (plano da fase atual).

---

## 1. O que é

App de finanças pessoais **em produção, com dados reais do dono**: caderninho de ganhos e gastos com dois cofres (**Casa** e **Pessoal**), contas fixas, parcelamentos, caixinhas, leitura de fatura por IA, Pix do BTG lançados automaticamente, patrimônio, avisos por e-mail e dados de mercado (juros, inflação, Tesouro Direto, B3, balanços da CVM).

- **Stack: só Supabase + GitHub** (ADR 0001). Páginas estáticas no GitHub Pages (`https://rfn7.github.io/rfn-financas/`), Supabase para Auth, Postgres e Edge Functions, GitHub Actions para coletas pesadas. Não é Artifact nem Firebase: instruções antigas nesse sentido estão obsoletas.
- Repositório **público** `RFN7/rfn-financas`, branch `main` protegida.
- Supabase: projeto `financas-rf`, id `lckyrmhlrvuprkbqapez`.
- Marca RFN: tema escuro com vermelho neon, português do Brasil.

## 2. Regras inegociáveis

### Segurança
1. **Nunca reabrir acesso anônimo** ao banco: nenhuma política `to anon`, nenhum `grant` para `anon`, nenhum schema novo exposto na API.
2. **Nunca pôr segredo no código** nem no GitHub em texto: chaves, tokens, service role. Segredos ficam nos Secrets do Supabase, nos Secrets do GitHub Actions ou nas Propriedades do Apps Script. Localmente, no Keychain do Mac.
3. **Sem chave fixa** nas funções (a `x-rfn-key` foi removida); automação usa **token de dispositivo** com escopo.
4. Toda Edge Function nova passa por `authorize()` de `supabase/functions/_shared/auth.ts`.
5. **Não expor dados pessoais do dono** (e-mail, nomes de terceiros, valores) em arquivos do repositório, commits ou PRs.
6. **Nada move dinheiro:** nenhuma ordem de compra/venda, transferência ou operação financeira. Agentes de IA começam **somente leitura**. Telas de mercado são só acompanhamento, nunca recomendação.
7. **Nenhum dado fictício** em produção e **não simular conexão com API real**. Todo número mostrado tem fonte e data; sem dado, mostra "sem dado"/"desatualizado", nunca um chute.

### Processo
8. Mostrar ao dono **como é hoje e como fica** e **esperar aprovação** antes de mudança estrutural ou destrutiva.
9. Preservar o que já funciona; as regras do app da seção 7 não podem quebrar.
10. Nunca editar nem renumerar migration já aplicada (os buracos na numeração são intencionais). Correção = migration nova.
11. Não usar `psql` direto no banco de produção; usar o MCP do Supabase (dry-run + `apply_migration`).
12. Testar antes de dizer que funciona; nunca deixar dado de teste gravado.

## 3. Arquitetura

```
iPhone / Mac (GitHub Pages) ──login (link mágico)──▶ Supabase Auth
   │ lê o cofre (RLS por membro)
   ├──────────────▶ public.ledger (1 JSON por cofre: lançamentos, caixinhas, contas, dívidas)
   ├──▶ Edge Functions quickadd / analyze ──▶ Gemini (fatura, recibo, frase)
   └──▶ funções do banco (rpc, security invoker) ──▶ schemas fin (privado) e mkt (mercado)

Gmail (e-mails do BTG) ─▶ Apps Script (15 min) ─token─▶ btgingest ─▶ cofre Pessoal
Apps Script (8h) ─token─▶ avisos ─▶ e-mail ao dono (MailApp)
pg_cron 23h55 ─▶ fin.registrar_patrimonio()      pg_cron 7h e 19h ─▶ mkt.coletar_bcb() (Banco Central)
GitHub Actions ─token RFN_MKT_TOKEN─▶ mktingest ─▶ mkt.tesouro / mkt.b3_cotacoes / mkt.fundamentos
```

### Arquivos

| Caminho | O que é |
|---|---|
| `painel.html` | Painel completo (Casa/Pessoal, troca pelo ícone 🏠/👤). Menu **Ferramentas** = array `TOOLS` |
| `pessoal.html` | Atalho para `painel.html?cofre=pessoal` |
| `gasto.html` | Lançamento rápido (ícone "RFN Gasto" no iPhone) |
| `index.html` | Entrada |
| `rfn-auth.js` | Login via REST do Supabase Auth, sem dependências; sessão em `localStorage` `rfn.auth.v1` |
| `js/patrimonio.js` | Tela Patrimônio (`window.RFNpat`), comparação com CDI/IPCA, conta Tesouro |
| `js/avisos.js` | Configuração dos avisos por e-mail |
| `js/indicadores.js` | Tela Indicadores (`window.RFNind`): BCB + Tesouro Direto |
| `js/watchlist.js` | Tela Watchlist (`window.RFNwatch`): cotações B3 + fundamentos CVM + alertas de mercado |
| `js/ficha.js` | Ficha da empresa (`window.RFNficha`, botão 📄 na Watchlist; Fase 5.6) |
| `js/pergunte.js` | "Pergunte ao RFN" e resumo escrito do mês (Fase 5.3/5.5) |
| `supabase/functions/*` | Edge Functions (Deno) + `_shared/auth.ts` |
| `supabase/functions/_shared/` (Fase 5) | `llm.ts` (única porta para o Claude: teto + custo), `ferramentas.ts` (11 ferramentas só leitura), `pergunta.ts`, `resumo.ts`, `ficha.ts`, `validador.ts` (conferidor de números; `formatoBR` passa decimal "52.2%" para "52,2%" só depois de conferido), `regras.ts` (recomendação/ordem), `embed.ts` (Gemini, só dado público), `avaliacao*.ts` (5.7), `mcp_util.ts` (5.8); testes `*_test.ts` só com dados inventados |
| `supabase/migrations/` | Histórico do banco (SQL exatamente como aplicado) |
| `supabase/legacy/` | Referência de tabelas antigas (não rodar) |
| `scripts/tesouro_coleta.py`, `b3_coleta.py`, `cvm_fundamentos.py`, `docs_coleta.py` | Coletores (Python só biblioteca padrão) |
| `scripts/check-scripts.mjs`, `check-secrets.sh` | Checagens do CI (sintaxe dos `<script>` e segredos) |
| `scripts/deploy-functions.sh` | Deploy das funções pelo Supabase CLI |
| `tests/smoke.mjs` | Teste das páginas com Playwright (CI) |
| `tests/py/` | Testes Pytest dos cálculos de fundamentos |
| `.github/workflows/` | `ci.yml`, `tesouro.yml`, `b3.yml`, `cvm.yml`, `docs.yml` |
| `docs/adr/0001–0005` | Decisões: só Supabase+GitHub, dados híbridos, avisos pelo Gmail, telas novas em `js/`, saldos informados |
| `docs/apps-script/avisos.gs` | Cópia sem segredos do Apps Script dos avisos |
| `docs/fase2/`, `docs/fase4/`, `docs/fase5/`, `docs/relatorio-fase3.md` | Planos e relatórios das fases |
| `PRD.md` | Requisitos originais (set/2026) |

## 4. Banco de dados

### 4.1 Cofres e identidade
- `public.ledger`: **uma linha por cofre**, todo o estado em JSON (`entries`, `boxes`, `bills`, `billsPaid`, `debts`, `metaMes`, `updatedAt`). Formato em DOCS §2.2. O app só faz `SELECT` e `UPDATE` (sem INSERT).
- `vaults` (slug `casa`/`pessoal`), `households`, `household_members` (papel `owner`/`member`/`viewer`), `household_invites` (vira membro no primeiro login).
- `ledger_history`: cópia do estado anterior a cada UPDATE/DELETE (gatilho). É o backup: ver RUNBOOK §2.
- `device_tokens`: tokens de automação, **só o SHA-256**, com escopos `função:cofre` ou `função:*` e `revoked_at`.
- RLS: lê quem é membro; altera `owner`/`member`. Cadastro de usuário novo desligado.

### 4.2 Schema `fin` (dados privados novos, Fase 3+)
Não exposto na API. Acesso por funções em `public`. Permissão central: `fin.pode(vault_id, papel_mínimo)`. Data de Brasília: `fin.hoje()`.

| Objeto | Para quê |
|---|---|
| `fin.contas` | Contas do cofre (corrente, poupança, investimento, cartão, carteira, outro); `origem_auto='btg'` (no máx. 1 por cofre); `tesouro_tipo/venc/qtd` para conta do Tesouro |
| `fin.saldos` | Saldo informado por conta e dia |
| `fin.patrimonio_mensal` | Foto do mês (só `pg_cron` grava) |
| `fin.metas_categoria` | Limites do Orçamento |
| `fin.avisos_config`, `fin.avisos_enviados` | Avisos por e-mail (cada item 1x por mês); `mercado` liga os alertas de mercado |
| `fin.watchlist` | Códigos acompanhados por cofre (máx. 50) |
| `fin.alertas` | Regras de alerta de mercado por cofre (máx. 30): `queda_dia`, `alta_dia`, `preco_abaixo`, `preco_acima`, `tesouro_taxa_acima`, `tesouro_taxa_abaixo`, `selic_mudou` |
| `fin.alertas_disparos` | Cada alerta enviado (`unique(alerta_id, ref)`, ref = data do dado); só `avisos_pendentes` grava |
| `fin.v_lancamentos` | Lançamentos do JSON em linhas (security invoker) |

### 4.3 Schema `mkt` (dados públicos de mercado, Fase 4)
Leitura só por `authenticated` (RLS `using (true)`); anônimo revogado. Gravação só por funções `security definer` executáveis por `service_role`/`pg_cron`.

| Objeto | Fonte | Coleta |
|---|---|---|
| `mkt.series`, `mkt.observacoes` | Banco Central SGS: `selic_meta` 432, `selic` 1178, `cdi` 12, `cdi_anual` 4389, `ipca` 433, `ipca_12m` 13522, `poupanca` 195 | `mkt.coletar_bcb()` via `pg_cron` (extensão `http`; 10 s conexão, 20 s por série, job com `statement_timeout` 6 min) |
| `mkt.tesouro` | Tesouro Transparente `PrecoTaxaTesouroDireto.csv` (~15 MB) | `tesouro.yml` (dias úteis 08h15 e 19h15 BRT) |
| `mkt.b3_cotacoes` | B3 COTAHIST diário (`COTAHIST_Dddmmyyyy.ZIP`; 404 até sair à noite). Só BDI 02 ações, 12 FIIs, 14 ETFs, mercado 010 | `b3.yml` (dias úteis 20h30 e 08h BRT) |
| `mkt.fundamentos`, `mkt.cvm_tickers` | CVM dados abertos: DFP (balanço anual) + FCA (código → CNPJ) | `cvm.yml` (segundas 09h BRT) |
| `mkt.coletas` | Log de toda coleta (fonte, ok/erro, linhas, HTTP) | — |

### 4.3b Schema `ai` (assistente de IA, Fase 5.1)
Fechado para anônimo, não exposto na API. `ai.config` (linha única: ligado, modelo `claude-haiku-5-5` desde 16/12/2026, teto mensal em R$, padrão 60), `ai.precos` (US$ por milhão de tokens por modelo, conferido em 16/12/2026), `ai.execucoes` (cada chamada: tipo, status, tokens, custo US$/R$, PTAX; **não guarda texto de pergunta nem de resposta**; RLS: cada um lê as próprias). Câmbio: série `dolar_ptax` (SGS 1) coletada junto com o BCB. Funções: `public.ia_teto_verificar()` e `public.ia_registrar(p)` (só `service_role`, chamadas por `_shared/llm.ts`); `public.ia_uso_resumo()` e `public.ia_config_salvar(p_teto, p_ativo)` (painel; `security definer` de propósito, conferem membro/dono por dentro). Sem PTAX dos últimos 10 dias, o assistente não chama a IA. Modelo fora da tabela é cobrado pelo maior preço (`preco_estimado`). Tipos em `ai.execucoes.tipo`: `teste`, `pergunta`, `resumo_mes`, `ficha`, `avaliacao`.
- **5.7** `ai.avaliacoes` (cada rodada da avaliação real: notas em %, custo, detalhes; RLS sem política, tudo revogado): `ia_avaliacao_iniciar(p_user)` (definer, só `service_role`; só o dono; 1 rodada a cada 10 min, trava por advisory lock), `ia_avaliacao_concluir(p_id, p)` (só `service_role`), `ia_avaliacoes_listar()` (definer, `authenticated`, confere dono; últimas 10).

### 4.3c Schema `docs` (documentos oficiais públicos, Fase 5.4)
`docs.documentos` (fonte `cvm`/`fnet`/`copom`, chave, versão, `hash`, `status` vigente/substituído, link oficial) e `docs.trechos` (texto por página, `tsv` em português + GIN, `embedding` vector(768) + HNSW). Só leitura logado, por `docs_buscar(...)` (palavra-chave + vetor) e `docs_recentes(...)`. A coleta (`docs.yml`, terça 9h) grava por `docs_plano()`, `docs_ingerir(p_doc, p_trechos)` e `docs_fim(...)` (definer, só `service_role`). Embeddings: Gemini `gemini-embedding-001` (dado público apenas; cota grátis, documentos que estouram a cota ficam para a semana seguinte). Em 23/12/2026: 141 documentos vigentes (110 CVM, 27 FII, 4 atas do Copom) e 1.924 trechos, todos com vetor.

### 4.4 Funções do banco (estado real em 15/12/2026)

**Chamadas pelo app** (`security invoker`, só `authenticated`):

| Função | Tela |
|---|---|
| `metas_listar(p_cofre)`, `metas_salvar(p_cofre, p_metas)` | Orçamento |
| `patrimonio_resumo(p_cofre)`, `conta_salvar(p_cofre, p_conta)`, `conta_arquivar(p_conta)`, `saldo_informar(p_conta, p_valor, p_data)` | Patrimônio |
| `avisos_config_ler(p_cofre)`, `avisos_config_salvar(p_cofre, p_cfg)` | Contas a vencer › Avisos |
| `indicadores_resumo()`, `tesouro_resumo()` | Indicadores |
| `watchlist_listar(p_cofre)`, `watchlist_adicionar(p_cofre, p_ticker)`, `watchlist_remover(p_cofre, p_ticker)` | Watchlist |
| `alertas_listar(p_cofre)`, `alerta_salvar(p_cofre, p_alerta)`, `alerta_remover(p_alerta)` | Watchlist › Alertas |
| `resumo_mes(p_cofre, p_mes)`, `contas_mes(p_cofre, p_mes)`, `caixinhas_resumo(p_cofre)` | ferramentas do assistente e do MCP (Fase 5.2) |
| `docs_buscar(p_consulta, p_embedding, p_ticker, p_fonte, p_limite)`, `docs_recentes(p_ticker, p_fonte, p_limite)` | busca em documentos (5.4) |
| `ficha_empresa(p_cofre, p_ticker)` | Watchlist › 📄 ficha (5.6) |

Auxiliares em `fin` (invoker, `authenticated`): `fin.alertas_avaliar(p_vaults)` (estado de cada regra com o dado mais recente e o texto do aviso) `fin.num_br(valor, casas)` (número no formato brasileiro) e `fin.coletas_saude()` (Fase 4.8: estado de cada coleta automática; também em `indicadores_resumo().saude`).

**Só servidor** (`security definer`, sem `authenticated`/`anon`): `resumo_dados(p_user, p_mes, p_cofre)` (resumo escrito, 5.5), `avisos_pendentes(p_user, p_registrar)` (função `avisos`), `fin.registrar_patrimonio()` e `mkt.coletar_bcb(p_desde)` (`pg_cron`), `tesouro_ingerir(p_linhas)`, `b3_ingerir(p_linhas)`, `cvm_ingerir(p_tickers, p_fundamentos)` (`service_role`, via `mktingest`).

### 4.5 Cálculos importantes
- **Saldo estimado do BTG** (ADR 0005): último saldo informado + entradas − saídas `src="btg"` posteriores.
- **Patrimônio líquido** = contas − faturas de cartão − parcelas restantes das dívidas.
- **Conta Tesouro**: quantidade × `pu_venda` do último dia (bruto, antes de IR/custódia); aviso se preço > 7 dias.
- **CDI do mês/12 meses**: Π(1 + taxa diária) − 1. **IPCA no ano**: produto dos meses.
- **Fundamentos** (`scripts/cvm_fundamentos.py`): cada conta lida pelo **código e pela descrição** (DFP consolidado se houver, senão individual; última versão; exercício "ÚLTIMO"). LPA = lucro controladora ÷ ações; VPA = PL controladora ÷ ações; ROE = lucro ctrl ÷ PL ctrl (vazio se PL ≤ 0); margem = lucro ÷ receita; EBITDA = EBIT + D&A (DVA 7.04.01); dívida líquida = empréstimos CP+LP − caixa − aplicações; DL/EBITDA vazio se EBITDA ≤ 0. Bancos/seguradoras ficam sem receita, margem e dívida.
- **Alertas de mercado (4.7):** dado velho não dispara (B3 até 5 dias, Tesouro até 7, Selic até 10). Variação do dia compara o último pregão com o anterior e avisa no máx. 1x por pregão; preço-alvo e taxa do Tesouro (`coalesce(taxa_compra, taxa_venda)`) avisam 1x e desligam a regra (o dono reativa); Selic usa `selic_meta` só até hoje (a série traz datas futuras) e só mudanças depois de criar a regra. O texto descreve o fato e a regra, nunca sugere compra ou venda. Entram no e-mail das 8h via `avisos_pendentes` (item `tipo: "mercado"`, campo `texto`).
- **Monitor de coletas (4.8):** `fin.coletas_saude()` lê `mkt.coletas` e marca cada fonte como `ok`, `falhou` (última tentativa com erro), `atrasada` (sem sucesso há mais que o limite: BCB 30 h, Tesouro e B3 80 h, CVM 198 h) ou `nunca`. Aparece em Indicadores (bloco "Coletas automáticas") e no e-mail das 8h como item `tipo: "coleta"` (sem cofre, não registra: repete todo dia até voltar), para quem tem avisos e "Alertas de mercado" ligados. Ao criar coletor novo, incluir a fonte na lista de `fin.coletas_saude` com o limite certo.
- **Pegadinha da CVM:** a quantidade de ações às vezes vem **em milhares** sem indicação (Vale, Itaú). O script confere com o preço da B3 (P/VP entre 0,1 e 50, fator 1 ou 1000); sem conferência, P/L e P/VP **não** são mostrados. P/L e P/VP são calculados na leitura com o fechamento do dia.

## 5. Edge Functions

| Função | Para quê | Quem chama | Auth |
|---|---|---|---|
| `quickadd` | Lançar, editar, desfazer, caixinhas, contas, dívidas, CSV, resumo | painel, `gasto.html` | sessão |
| `analyze` | Fatura/recibo (imagem/PDF) ou texto livre → itens (Gemini) | painel | sessão |
| `btgingest` | Pix do BTG (dedup por `ext`) | Apps Script | token `btgingest:pessoal` |
| `avisos` | `previa` (painel) e `pendentes` (registra): contas, metas e alertas de mercado | painel, Apps Script 8h | sessão / token `avisos:*` |
| `mktingest` | Recebe dados públicos: fonte `tesouro`, `b3` (`linhas`) ou `cvm` (`tickers`, `fundamentos`), valida campo a campo e chama `*_ingerir` | GitHub Actions | **só** token `mktingest:*` (sessão de usuário → 403) |
| `assistente` | `status`, `teste`, `ferramentas`/`ferramenta` (5.2), `pergunta` ("Pergunte ao RFN", 5.3/5.4), `resumo` (5.5), `ficha` (pontos de atenção, 5.6), `avaliacao`/`avaliacoes` (5.7, só o dono). Toda resposta passa pelo conferidor (`_shared/validador.ts`: número/data fora dos dados → refaz 1x, depois some) e pelo detector de recomendação (`_shared/regras.ts`) | painel, Apps Script (resumo do dia 1º) | **só** sessão (resumo do Apps Script: token `avisos:*`) |
| `mcp` | Servidor MCP por HTTP (JSON-RPC, sem stream), **somente leitura**, para Claude/Claude Code: `initialize`, `tools/list`, `tools/call` com as 11 ferramentas de `_shared/ferramentas.ts` + parâmetro `cofre`. Roda as mesmas funções do banco como o dono do token (`set local role authenticated` + `request.jwt.claims` em transação, `_shared/mcp_util.ts` com lista fechada e valores só como parâmetro). Sem IA, custo zero | Claude Code (`claude mcp`, servidor `rfn-financas`) | **só** token `mcp:*` no header `x-rfn-device` (Bearer é ignorado) |
| `pluggy` | Desativada (410) | ninguém | — |

- Todas com `verify_jwt=false`; a autorização é o `authorize(req, fn, cofre|null, 'read'|'write')`.
- CORS: `https://rfn7.github.io`, `http://localhost:8080`, `http://127.0.0.1:8080`.
- Funções que gravam no cofre mantêm `updatedAt = max(atual, agora) + 1`.
- Deploy: `scripts/deploy-functions.sh <nome>` (Supabase CLI) **ou** MCP `deploy_edge_function` com entrypoint `source/index.ts` e **todos** os arquivos importados, cada um com o conteúdo real completo (nunca arquivo vazio ou provisório). `assistente` leva 14 arquivos (`_shared/auth, llm, embed, validador, pergunta, ferramentas, resumo, ficha, ficha_util, regras, avaliacao, avaliacao_rodar, avaliacao_casos`); `mcp` leva 5 (`_shared/auth, ferramentas, embed, mcp_util`). O repositório é a fonte da verdade. Arquivos de teste importam só módulos puros (`llm.ts` e `ferramentas.ts` leem o ambiente ao carregar).

### Segredos e tokens (só nomes, nunca valores)
- Supabase Secrets: `GEMINI_API_KEY`, `ANTHROPIC_API_KEY` (Fase 5, criada pelo dono no Console da Anthropic; toda chamada passa por `_shared/llm.ts`, que confere o teto antes e registra o custo depois; SDK `npm:@anthropic-ai/sdk` com versão fixa e publicada há mais de 24 h).
- Token do MCP: "Claude Code MCP (somente leitura)", escopo `mcp:*`, **só no Chaveiro do macOS** (serviço `RFN token MCP`). O Claude Code lê pelo `headersHelper` `~/.local/bin/rfn-mcp-headers` a cada conexão; nada do token fica no `~/.claude.json`.
- Apps Script (Propriedades): `RFN_DEVICE_TOKEN` (token "Apps Script BTG (Gmail) v2", `btgingest:pessoal`), `RFN_AVISOS_TOKEN` ("Apps Script Avisos (Gmail) v2", `avisos:*`).
- GitHub Secret `RFN_MKT_TOKEN` (token "GitHub Actions Mercado (Tesouro)", `mktingest:*`, usado por Tesouro, B3 e CVM). Cópia local no Keychain: serviço "RFN token GitHub Actions Mercado", conta `rfn`.
- Criar/revogar token: RUNBOOK §4 (gera com `openssl rand -hex 24`, prefixo `rfn_dev_`, grava só o hash).

## 6. Agendamentos

| O quê | Onde | Quando (Brasília) |
|---|---|---|
| `rfn-patrimonio-diario` | `pg_cron` `55 2 * * *` | 23h55 |
| `rfn-mercado-bcb` | `pg_cron` `0 10,22 * * *` | 7h e 19h |
| Tesouro | `tesouro.yml` | dias úteis 08h15 e 19h15 (input `dias`, padrão 10) |
| B3 | `b3.yml` | dias úteis 20h30 e 08h (input `dias`, padrão 7) |
| CVM | `cvm.yml` | segundas 09h (roda Pytest antes de enviar) |
| Documentos (CVM, FII, Copom) | `docs.yml` | terças 09h (embeddings no Gemini; o que estourar a cota fica para a semana seguinte) |
| Resumo escrito do mês | Apps Script (`rfnResumoMensal`, junto dos avisos) | dia 1º, 8h (1º envio: 01/01/2027) |
| BTG | Apps Script | a cada 15 min |
| Avisos | Apps Script | 8h |
| CI de segurança | `ci.yml` (inclui a avaliação da IA com casos fictícios, meta 100%) | todo dia 06h17 + todo PR/push |

Coletas são idempotentes: repetir não duplica (upsert só quando o valor muda).

## 7. Regras do app que não podem quebrar (bugs já resolvidos)
1. **Vírgula decimal:** dinheiro com `inputmode="decimal"` e parser que aceita `35,50` e `1.234,56`; nunca `type="number"`.
2. **Vazio nunca vence dado real:** nenhuma tela grava cofre vazio por cima do servidor.
3. **Carimbo monotônico** `updatedAt` em toda gravação.
4. **Saneamento antes de desenhar:** datas válidas, números, `parc >= 1`; a tela nunca congela.
5. **Importação sem duplicar** (`ext`).
6. **Editar/excluir inline**, sem pop-ups que falham no celular.

Semântica de lançamento: `parc:1` avulso; `parc:N` parcelado (`amount` = total, N meses); `fixed:true` fixo mensal.

## 8. Como trabalhar

### Fluxo de mudança
1. Ramo novo a partir da `main` → commit (mensagem em português, terminando com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`) → `git push` → `gh pr create` (corpo termina com `🤖 Generated with [Claude Code](https://claude.com/claude-code)`).
2. CI precisa das 3 checagens verdes: **"Sintaxe e segredos"** (sintaxe dos scripts, segredos, `deno check`, `deno test`, Pytest, `py_compile`), **"Páginas abrem sem erro"** (Playwright), **"Banco fechado para anônimos"** (toda tabela `fin`/`mkt` e toda função nova testadas como anônimo). Não renomear esses jobs (a proteção da `main` depende dos nomes).
3. `gh pr merge N --merge` → GitHub Pages publica em ~1 min (conferir `pages/builds/latest` = `built <hash>`).

### Mudança no banco
1. Escrever o SQL num arquivo temporário.
2. **Dry-run** pelo MCP `execute_sql`: `begin; <migration>; <testes>; do $$ ... raise exception 'DRYRUN %' ...` (a exceção desfaz tudo). Testar: caso feliz, duplicado, entrada inválida, outro usuário (`set local role authenticated` + `request.jwt.claims`) e anônimo (deve dar 42501).
3. `apply_migration` (nome `faseN_assunto`).
4. Conferir `md5(array_to_string(statements, E'\n'))` em `supabase_migrations.schema_migrations` = `md5 -q` do arquivo.
5. Copiar para `supabase/migrations/<versão gravada>_<nome>.sql`.
6. Função nova em `public`: `revoke all ... from public, anon` + `grant execute ... to authenticated` (ou `service_role`), e incluir no CI anônimo.

### Tela nova
- Arquivo próprio em `js/` (ADR 0004) expondo `window.RFNxxx.open()`, carregado por `<script src="js/...">` no `painel.html` e ligado ao array `TOOLS`.
- Usar os globais do painel: `SB`, `cofre`, `RFN.fetch`, `toast`, `brl0`. Chamar RPC por `RFN.fetch(SB + '/rest/v1/rpc/<função>', ...)`.
- Mostrar sempre a **fonte e a data** do dado.

### Coletor novo
- Python **só biblioteca padrão**, rodado com `python3 -I`; arquivos baixados são dados não confiáveis.
- Envia para `mktingest` com header `x-rfn-device: $RFN_MKT_TOKEN`; validar no coletor **e** na função.
- Cálculo com teste Pytest usando dados reais conhecidos.

### Testes locais
- Páginas: `python3 -m http.server 8080` e abrir `http://localhost:8080/painel.html` (login funciona; dados são reais).
- Teste de tela sem gravar nada: script `.mjs` temporário em `tests/` com Playwright (`tests/node_modules`) e `chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true })`, substituindo `window.RFN.fetch` por respostas simuladas; apagar o `.mjs` depois. Não commitar `tests/package-lock.json`, `__pycache__/`, `.pytest_cache/`.
- Cálculos: `python3 -m pytest -q tests/py`.
- Coleta real local: `RFN_MKT_TOKEN=$(security find-generic-password -a rfn -s "RFN token GitHub Actions Mercado" -w) python3 -I scripts/<coletor>.py`.

## 9. Histórico das fases

| Fase | Entregas | Estado |
|---|---|---|
| 0 Segurança | Fim do acesso anônimo, RLS por membro, tokens de dispositivo, chave fixa removida, CI de segurança, `ledger_history` | concluída (12/12/2026) |
| 1–2 Base | Login por link mágico, painel/gasto no GitHub Pages, planos e contratos (`docs/fase2/`) | concluída |
| 3 Organização | Schema `fin`, Orçamento no servidor, Patrimônio (contas, saldos, evolução), avisos por e-mail | concluída (13/12/2026, `docs/relatorio-fase3.md`) |
| 4.1–4.3 | Schema `mkt`, indicadores BCB, patrimônio vs CDI/IPCA | PR #10 |
| 4.4 / 4.4b | Tesouro Direto (coleta no GitHub) e conta Tesouro no Patrimônio | PR #11, #12 |
| 4.5 | Cotações B3 (COTAHIST) e Watchlist | PR #13 |
| 4.6 | Fundamentos CVM (DFP) com Pytest; P/L, P/VP, ROE, margem, DL/EBITDA na Watchlist | PR #14 (15/12/2026) |
| 4.7 | Alertas de mercado determinísticos no e-mail das 8h (Watchlist › Alertas) | PR #16 (15/12/2026) |
| 4.8 | Fechamento: monitor de coletas (Indicadores + e-mail), RUNBOOK §15, `docs/fase4/relatorio.md` | PR #17 (15/12/2026) |
| **Fase 4** | **concluída** | 15/12/2026 |
| 4.5b | Ações/FIIs no Patrimônio: `fin.contas.b3_ticker` + `b3_qtd`, saldo = cotas × fechamento B3 (`patrimonio_resumo`); código entra na Watchlist e o card Minhas ações mostra cotas e posição (migration 20261217043901) | concluída 17/12/2026 |
| 5.1 | Base da IA: schema `ai`, teto mensal em R$, registro de custo, Haiku 5.5 | PR #19 (17/12/2026) |
| 5.2 | 9 ferramentas somente leitura (`_shared/ferramentas.ts`) | PR #23 |
| 5.3 | "Pergunte ao RFN" com conferidor de números | PR #24 |
| 5.4 | Documentos oficiais (CVM, FII, Copom) com busca por palavra e vetor; +2 ferramentas | PR #25 |
| 5.5 | Resumo escrito do mês (painel e e-mail do dia 1º) | PR #26 |
| 5.6 | Ficha da empresa na Watchlist (números sem IA + pontos de atenção) | PR #27 (18/12/2026) |
| 5.7 | Avaliação da IA: casos fictícios no CI (100%) + rodada real sob demanda; detector de recomendação | PR #28 (23/12/2026) |
| 5.8 | Função `mcp` (Claude Code lê os dados, só leitura, token `mcp:*`), fechamento | PR #29 |
| **Fase 5** | **concluída** (`docs/fase5/relatorio.md`) | 23/12/2026 |

### Lições aprendidas
- O Postgres do Supabase **não consegue baixar** o CSV do Tesouro (timeout/SSL): coletas de arquivos grandes vão para GitHub Actions + `mktingest`.
- brapi sem token só serve 4 ações: trocado pelo COTAHIST oficial da B3.
- `least(NULL, x)` devolve `x` no Postgres: usar `case` para "sem dado ainda".
- Coleta HTTP dentro do `pg_cron` precisa de timeout por requisição e `statement_timeout` do job, senão morre sem log.
- Com `python3 -I`, a pasta do script sai do `sys.path`: importar módulo irmão exige `sys.path.insert(0, dirname(__file__))`.
- Quantidade de ações da CVM pode vir em milhares (ver §4.5).
- IA: todo número da resposta tem de existir nos dados da ferramenta (inclusive "em 30 dias" → a ferramenta traz `var_30d_janela_dias`). Regex de detecção sempre com flag `i`; "venda" também é substantivo ("a venda de ações").
- Deploy pelo MCP com arquivo provisório derruba a função: mandar sempre todos os arquivos completos.
- MCP: sem sessão do painel, as funções `security invoker` rodam como o usuário com `set local role authenticated` + `request.jwt.claims` dentro de transação; o RLS filtra igual.

## 10. Pendências do lado do dono
- Revisar os Pix na aba "Pix a revisar", preencher o Patrimônio e lançar a renda de dezembro.
- Rodar a avaliação real da IA (RUNBOOK §17) sempre que o modelo ou as instruções mudarem.
- Colar a versão nova de `docs/apps-script/avisos.gs` no Apps Script (mostra alertas de mercado e coletas com problema), autorizar e rodar `instalarGatilhoAvisos`. Os avisos (com "Alertas de mercado") já foram ligados nos dois cofres em 15/12/2026.
- Criar os alertas desejados em Watchlist › Alertas.
- Cadastrar as contas do Patrimônio (incluindo títulos do Tesouro).
- Abrir logado e conferir Indicadores, Patrimônio (Tesouro) e Watchlist.

## 11. Estilo
Português do Brasil, linguagem simples para o dono (não técnico); tema escuro com vermelho neon; sem dependências novas nas páginas sem necessidade; números no formato brasileiro (`1.234,56`, datas `dd/mm/aaaa`).
