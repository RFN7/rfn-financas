# RFN Finanças — Documentação técnica

Atualizado em 15/12/2026 (Fase 4 concluída). Visão geral e regras de trabalho: [CLAUDE.md](CLAUDE.md). Descreve o app **como ele roda hoje**.

## 1. Componentes

| Componente | Onde | Função |
|---|---|---|
| Páginas estáticas | GitHub Pages, repositório `RFN7/rfn-financas`, branch `main` | `painel.html`, `pessoal.html`, `gasto.html`, `index.html` |
| Login | `rfn-auth.js` + Supabase Auth | Link mágico por e-mail; sessão em `localStorage` (`rfn.auth.v1`), renovada sozinha |
| Banco | Supabase `financas-rf` (`lckyrmhlrvuprkbqapez`), Postgres | `public.ledger`: uma linha por cofre, com todo o estado em JSON |
| Funções | Supabase Edge Functions (Deno) | `quickadd`, `analyze`, `btgingest`, `avisos`, `mktingest` (ativas), `pluggy` (desativada, 410) |
| Dados novos (Fase 3) | schema `fin` no mesmo Postgres | Contas, saldos, patrimônio mensal, limites por categoria, avisos. Lido pelo painel só por funções do banco (`/rest/v1/rpc/...`) |
| Agendamento | `pg_cron` no Supabase | `rfn-patrimonio-diario`, 02:55 UTC (23h55 em Brasília): foto do patrimônio do mês; `rfn-mercado-bcb`, 10h e 22h UTC (7h e 19h): coleta do Banco Central (limite de 6 min, 20 s por série) |
| Coleta do Tesouro Direto | GitHub Actions (`.github/workflows/tesouro.yml`) | Dias úteis 08h15 e 19h15: baixa o arquivo público do Tesouro (~15 MB), envia os últimos 10 dias para a função `mktingest` |
| Fundamentos CVM | GitHub Actions (`.github/workflows/cvm.yml`) | Segundas 09h: DFP + FCA da CVM, cálculo testado, envio para `mktingest` |
| Coleta da B3 | GitHub Actions (`.github/workflows/b3.yml`) | Dias úteis 20h30 e 08h: arquivo oficial COTAHIST do dia (ações, FIIs, ETFs) para `mktingest` |
| Dados de mercado (Fase 4) | schema `mkt` no mesmo Postgres | Séries do Banco Central (SGS) coletadas pelo próprio banco (extensão `http`), sem chave nem token |
| IA | Google Gemini (chave só no secret `GEMINI_API_KEY`) | Ler faturas e recibos, entender frases, categorizar Pix |
| Automação BTG | Google Apps Script na conta do dono ("Automação BTG → App") | A cada 15 min lê e-mails do BTG e lança Pix no cofre Pessoal |
| Avisos por e-mail | Mesmo Apps Script, arquivo `avisos.gs` (cópia em `docs/apps-script/`) | Todo dia às 8h pede a lista à função `avisos` e manda um e-mail ao dono pelo Gmail (MailApp) |

## 2. Dados

### 2.1 Cofres

| Cofre | `vaults.slug` | Linha do `ledger` | Household |
|---|---|---|---|
| Casa | `casa` | `rfn7-cofre-a7Fk29Lm4Qx8` | Casa RFN (`shared`) |
| Pessoal | `pessoal` | `rfn7-pessoal-Zx91Kd4mQ8v7` | Pessoal Romero (`personal`) |

Os IDs das linhas **não são segredo**: o acesso é controlado por RLS (seção 3).

### 2.2 `public.ledger.data` (JSON de um cofre)

```ts
interface Cofre {
  entries: Entry[];                    // lançamentos
  boxes: Box[];                        // caixinhas
  bills: Bill[];                       // contas do mês (luz, internet…)
  billsPaid: Record<string, string[]>; // "AAAA-MM" -> ids de bills pagas
  debts: Debt[];                       // dívidas parceladas
  metaMes?: number;                    // meta de gasto do mês
  updatedAt: number;                   // carimbo monotônico (ms)
}
interface Entry { id: string; date: string /*AAAA-MM-DD*/; desc: string; cat: string; amount: number;
  type: 'in'|'out'; parc: number /*>=1*/; fixed?: boolean; src?: 'btg'; ext?: string /*id externo p/ dedup*/ }
interface Box   { id: string; name: string; emoji: string; saved: number; target: number }
interface Bill  { id: string; name: string; emoji: string; amount: number; dueDay: number; fixed: boolean }
interface Debt  { id: string; name: string; emoji: string; cat: string; total: number; parcelas: number;
  amount: number; start: string /*AAAA-MM*/; paid: string[] /*meses pagos*/ }
```

Semântica de `Entry`: `parc:1` = avulso (só no mês de `date`); `parc:N` = parcelado (`amount` é o total; aparece N meses a partir de `date`); `fixed:true` = fixo mensal.

### 2.3 Outras tabelas

| Tabela | Para quê |
|---|---|
| `households`, `household_members`, `vaults` | Quem é membro de qual cofre, com papel `owner`/`member`/`viewer` |
| `household_invites` | Convite por e-mail; vira membro automaticamente no primeiro login (gatilho em `auth.users`) |
| `device_tokens` | Tokens de automação (só o SHA-256), com escopo `função:cofre` e revogação |
| `ledger_history` | Cópia do estado **anterior** a cada UPDATE/DELETE no `ledger` (gatilho `trg_ledger_snapshot`) |
| Tabelas antigas | Vazias e fechadas; ver `supabase/legacy/` |

### 2.4 Schema `fin` (Fase 3, ADR 0002)

Os lançamentos **continuam no JSON** do `ledger`; o `fin` guarda só o que é novo. Não é exposto na API REST: o painel usa funções do banco em `public`.

| Objeto | Para quê |
|---|---|
| `fin.contas` | Contas do cofre (corrente, poupança, investimento, cartão, carteira, outro); no máximo uma com `origem_auto = 'btg'` por cofre |
| `fin.saldos` | Saldo informado por conta e dia (`unique(conta_id, data)`) |
| `fin.patrimonio_mensal` | Foto do mês: ativos, faturas, dívidas, líquido (gravada só pelo `pg_cron`) |
| `fin.metas_categoria` | Limite por categoria (Orçamento) e `% de aviso` |
| `fin.avisos_config` | Avisos ligados, dias de antecedência e tipos, por cofre |
| `fin.avisos_enviados` | O que já foi avisado (cada item uma vez por mês) |
| `fin.alertas` | Regras de alerta de mercado por cofre (Fase 4.7; máx. 30) |
| `fin.alertas_disparos` | Alertas já enviados (uma vez por dado: pregão, dia do Tesouro, mudança da Selic) |
| `fin.v_lancamentos` | Visão dos lançamentos do JSON em linhas (security invoker: respeita o RLS do `ledger`) |

**Funções do banco chamadas pelo painel** (security invoker, só `authenticated`):

| Função | Tela |
|---|---|
| `metas_listar(p_cofre)`, `metas_salvar(p_cofre, p_metas)` | Orçamento |
| `patrimonio_resumo(p_cofre)`, `conta_salvar(p_cofre, p_conta)`, `conta_arquivar(p_conta)`, `saldo_informar(p_conta, p_valor, p_data)` | Patrimônio |
| `avisos_config_ler(p_cofre)`, `avisos_config_salvar(p_cofre, p_cfg)` (só o dono grava) | Contas a vencer › Avisos |
| `indicadores_resumo()`, `tesouro_resumo()` | Indicadores |
| `watchlist_listar(p_cofre)`, `watchlist_adicionar(p_cofre, p_ticker)`, `watchlist_remover(p_cofre, p_ticker)` | Watchlist |
| `alertas_listar(p_cofre)`, `alerta_salvar(p_cofre, p_alerta)`, `alerta_remover(p_alerta)` | Watchlist › Alertas |

Só o servidor executa (security definer, sem acesso pelo app): `avisos_pendentes(p_user, p_registrar)` (função `avisos`) e `fin.registrar_patrimonio()` (`pg_cron`).

### 2.5 Schema `mkt` (Fase 4)

| Objeto | Para quê |
|---|---|
| `mkt.series` | Cadastro das séries: código, nome, unidade, fonte e número da série na fonte |
| `mkt.observacoes` | Valor por série e data (+ `data_fim` da poupança, `coletado_em`) |
| `mkt.coletas` | Cada coleta: ok/erro, linhas, status HTTP |

Séries do SGS/BCB: `selic_meta` (432), `selic` (1178), `cdi` (12), `cdi_anual` (4389), `ipca` (433), `ipca_12m` (13522), `poupanca` (195). Coleta: `mkt.coletar_bcb()` (security definer, só `pg_cron`), a partir de 10 dias antes do último dado; erro numa série não para as outras. Leitura: `public.indicadores_resumo()` (security invoker, só `authenticated`), que também calcula CDI do mês e de 12 meses (Π(1 + taxa diária) − 1) e IPCA no ano. Telas: Ferramentas › **Indicadores** (`js/indicadores.js`) e a linha de referência no Patrimônio.

`mkt.tesouro` (Fase 4.4): preço e taxa de cada título do Tesouro Direto por dia (fonte: Tesouro Transparente, `PrecoTaxaTesouroDireto.csv`). O Postgres não consegue baixar o arquivo; quem baixa é `scripts/tesouro_coleta.py` no GitHub Actions, que envia para a edge function `mktingest` (só token de dispositivo com escopo `mktingest:*`, guardado no Secret `RFN_MKT_TOKEN`). Gravação: `public.tesouro_ingerir` (só `service_role`). Leitura: `public.tesouro_resumo()` (só `authenticated`), seção Tesouro Direto na tela Indicadores.

Conta do Tesouro no Patrimônio (Fase 4.4b): `fin.contas` tem `tesouro_tipo`, `tesouro_venc` e `tesouro_qtd` (opcionais; só conta `investimento`, fora do BTG automático). O saldo dessa conta é estimado = quantidade × preço de resgate (`pu_venda`) do último dia em `mkt.tesouro`, valor bruto antes do IR e da custódia; não pede saldo informado. Aviso se o preço tiver mais de 7 dias.

`mkt.b3_cotacoes` (Fase 4.5): fechamento oficial de cada pregão da B3 (arquivo COTAHIST, sem token), só mercado à vista em lote padrão: ações (BDI 02), FIIs (12) e ETFs (14). Coleta: `scripts/b3_coleta.py` no GitHub Actions → `mktingest` (fonte `b3`) → `public.b3_ingerir` (só `service_role`). Watchlist por cofre em `fin.watchlist` (até 50 códigos; RLS por `fin.pode`), lida por `watchlist_listar` e alterada por `watchlist_adicionar`/`watchlist_remover`. Tela: Ferramentas › **Watchlist** (`js/watchlist.js`). Só acompanhamento: nada de ordem de compra ou venda. Preço de fechamento, não em tempo real; variação não inclui dividendos.

Fundamentos (Fase 4.6): `scripts/cvm_fundamentos.py` (GitHub Actions `cvm.yml`, segundas 09h) lê as DFPs dos dados abertos da CVM e o FCA (código de negociação → CNPJ), grava em `mkt.fundamentos` (contas + LPA, VPA, ROE, margem, dívida líquida/EBITDA) e `mkt.cvm_tickers` via `mktingest` (fonte `cvm`) → `public.cvm_ingerir` (só `service_role`). Cada conta é lida pelo código **e** pela descrição; bancos e seguradoras (outro modelo de balanço) ficam sem receita, margem e dívida. A CVM não informa se a quantidade de ações está em unidades ou milhares: o script confere com o preço da B3 (P/VP entre 0,1 e 50); sem conferência, P/L e P/VP não são mostrados. P/L e P/VP saem em `watchlist_listar` com o fechamento do dia. Testes: `tests/py/test_cvm_fundamentos.py` (balanços reais da WEG, Banco do Brasil e Vale), rodam no CI e antes de cada coleta.

Alertas de mercado (Fase 4.7): regras fixas por cofre em `fin.alertas` (queda/alta no dia em %, preço de fechamento abaixo/acima, taxa de um título do Tesouro abaixo/acima, Selic mudou), avaliadas por `fin.alertas_avaliar` com o dado mais recente já coletado. `avisos_pendentes` inclui os atendidos (item `tipo: "mercado"` com `texto`) quando o cofre tem avisos e a opção `mercado` ligados, e registra em `fin.alertas_disparos` depois do envio. Variação do dia: no máx. 1 aviso por pregão; preço-alvo e taxa: 1 aviso e a regra se desliga até ser reativada. Dado velho não dispara. O texto descreve o fato e a regra; nunca sugere compra ou venda.

Monitor de coletas (Fase 4.8): `fin.coletas_saude()` (invoker, `authenticated`) devolve, para BCB, Tesouro, B3 e CVM, a última tentativa, a última com sucesso e o status (`ok`, `falhou`, `atrasada` pelo limite de horas de cada fonte, `nunca`). `indicadores_resumo()` inclui o resultado em `saude` (tela Indicadores) e `avisos_pendentes` acrescenta um item `tipo: "coleta"` por fonte com problema, enquanto ele durar, para quem tem avisos e mercado ligados.

**Saldo estimado do BTG (ADR 0005):** último saldo informado da conta marcada como BTG + entradas − saídas com `src = "btg"` de data posterior. **Patrimônio líquido** = contas − faturas de cartão − dívidas parceladas restantes.

## 3. Segurança

- **RLS no `ledger`:** usuário autenticado lê se for membro do cofre (`ledger_select_members`) e altera se for `owner`/`member` (`ledger_update_members`). **Não existe acesso anônimo** (removido na Fase 0) nem INSERT pelo app.
- **Funções** (`_shared/auth.ts`) aceitam, nesta ordem:
  1. **Sessão** do usuário (`Authorization: Bearer <JWT>`), conferida no Supabase Auth e nos membros do cofre;
  2. **Token de dispositivo** (`x-rfn-device`), procurado pelo hash em `device_tokens`, com escopo obrigatório (ex.: `btgingest:pessoal`);
  A chave fixa antiga (`x-rfn-key`) foi removida do código em 13/12/2026.
- Leitura = qualquer membro; escrita = `owner`/`member`. Ações de leitura do `quickadd`: `summary`, `recent`, `boxes`, `bills`, `csv`, `receipt`.
- **Segredos:** só nos secrets das Edge Functions (`GEMINI_API_KEY`) e nas Propriedades do Apps Script (`RFN_DEVICE_TOKEN`, `RFN_AVISOS_TOKEN`). Nunca no código: o repositório é público.
- **Auth:** cadastro de novos usuários desligado; redirecionamento permitido só para `https://rfn7.github.io/rfn-financas/**`.
- **CORS das funções:** `https://rfn7.github.io`, `http://localhost:8080`, `http://127.0.0.1:8080`.

Tokens ativos (13/12/2026, trocados nesse dia): `Apps Script BTG (Gmail) v2` com escopo `btgingest:pessoal` e `Apps Script Avisos (Gmail) v2` com escopo `avisos:*`; `GitHub Actions Mercado (Tesouro)` com escopo `mktingest:*` (14/12/2026, Secret `RFN_MKT_TOKEN`, usado pelas coletas do Tesouro, B3 e CVM). O token do Atalho do iPhone foi revogado (substituído pela página `gasto.html`).

## 4. Funções

| Função | Ações | Quem chama |
|---|---|---|
| `quickadd` | `add` (padrão), `parse`, `receipt`, `summary`, `recent`, `undo`, `edit`, `boxes`, `box_add`, `box_new`, `bills`, `bill_new/edit/del/toggle`, `debt_new/pay/del`, `csv` | painel, gasto.html |
| `analyze` | leitura de fatura (imagens/PDF → `{itens:[…]}`) ou texto livre (`mode:"text"`) | painel (importar fatura, IA) |
| `btgingest` | `ingest` (lista de Pix com `ext` para não duplicar), `check` | Apps Script BTG |
| `avisos` | `previa` (lista sem registrar), `pendentes` (lista e registra; só token `avisos:*`); inclui alertas de mercado | painel (prévia), Apps Script (8h) |
| `mktingest` | fonte `tesouro`/`b3` (`linhas`) ou `cvm` (`tickers`, `fundamentos`); só token `mktingest:*` | GitHub Actions (tesouro, b3, cvm) |
| `pluggy` | nenhuma (responde 410) | ninguém |

As que gravam no cofre usam a service role, mantendo `updatedAt = max(atual, agora) + 1`. A `avisos` só lê o cofre e grava em `fin.avisos_enviados`.

## 5. Regras do app que não podem quebrar

Herdadas das versões anteriores (bugs já resolvidos):

1. **Vírgula decimal:** campos de dinheiro com `inputmode="decimal"` e parser que aceita `35,50` e `1.234,56`. Nunca `type="number"`.
2. **Vazio nunca vence dado real:** nenhuma tela pode gravar um cofre vazio por cima do servidor.
3. **Carimbo monotônico** em toda gravação (`updatedAt`).
4. **Saneamento antes de desenhar:** datas válidas, valores numéricos, `parc >= 1`; a tela nunca congela por dado ruim.
5. **Importação sem duplicar:** reimportar fatura ou e-mail do BTG não cria lançamento repetido (`ext`).
6. **Editar/excluir inline**, sem pop-ups que falham no celular.

## 6. Publicação

- **Páginas:** pull request → checagem automática → merge na `main` → GitHub Pages.
- **Funções:** `scripts/deploy-functions.sh` (o código do repositório é a fonte da verdade).
- **Banco:** migration nova em `supabase/migrations/`; não editar migrations aplicadas.
- Ver também [RUNBOOK.md](RUNBOOK.md).
