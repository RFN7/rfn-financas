# Fase 2: contratos das funções novas (rascunho)

Valem as regras de hoje: autorização por `_shared/auth.ts` (sessão do usuário ou token de dispositivo com escopo), CORS só das origens conhecidas, nenhuma chave no site. Todas recebem `POST` com JSON e respondem JSON. Erros: `{ "error": "..." }` com 400/401/403/404/500.

Como o navegador lê as tabelas `fin`: **pelas funções**, não direto pela API REST. Assim o schema `fin` não precisa ser exposto no PostgREST e a regra de negócio fica num lugar só. O RLS continua ligado como segunda barreira.

`cofre` é sempre `"casa"` ou `"pessoal"`. `mes` é `"AAAA-MM"`. Valores em reais, número com até 2 casas.

---

## `relatorio`: cancelada (ver ADR 0004, revisão)

O Comparativo do painel já tem todos os lançamentos e calcula a média localmente. O contrato abaixo fica só como registro.

### (registro) `relatorio`

**Entrada**
```json
{ "cofre": "casa", "mes": "2026-12", "comparar_meses": 3 }
```

**Saída**
```json
{
  "ok": true, "cofre": "casa", "mes": "2026-12",
  "totais": { "saidas": 0, "entradas": 0, "saldo_mes": 0 },
  "media_anteriores": { "saidas": 0, "entradas": 0, "meses_com_dado": 0 },
  "categorias": [
    { "categoria": "Mercado", "mes": 0, "media": 0, "variacao_pct": null, "lancamentos": 0 }
  ],
  "maiores_altas":  ["Mercado"],
  "maiores_quedas": ["Lazer"],
  "fonte": "ledger (JSON) via fin.v_lancamentos"
}
```
- `variacao_pct` é `null` quando a média anterior é 0 (sem divisão por zero e sem inventar percentual).
- Parcelados: segue exatamente a regra de soma que o painel usa hoje. A Fase 3 começa com um teste comparando o total do relatório com o total que o painel mostra no mesmo mês.

---

## `metas`: feita como funções do banco (Fase 3.3)

Em vez de Edge Function, o painel chama `public.metas_listar(p_cofre)` e `public.metas_salvar(p_cofre, p_metas)` pela API (`/rest/v1/rpc/...`) com a sessão do usuário. São `security invoker`: valem o RLS de `fin.metas_categoria`; anônimo não executa. O gasto do mês continua calculado no painel. Migration `20261213144603_fase3_metas_rpc.sql`.

### (registro) contrato original de `metas`

| `action` | Precisa | Faz |
|---|---|---|
| `listar` | ler | Limites + gasto do mês por categoria |
| `salvar` | member | Cria ou altera `{ categoria, limite, aviso_pct }` |
| `remover` | member | Desliga a meta (`ativa = false`) |

**Saída de `listar`**
```json
{
  "ok": true, "mes": "2026-12",
  "metas": [
    { "categoria": "Mercado", "limite": 0, "gasto": 0, "pct": 0, "estado": "ok" }
  ],
  "sem_meta": [ { "categoria": "Lazer", "gasto": 0 } ]
}
```
`estado`: `ok` (abaixo de `aviso_pct`), `perto` (entre `aviso_pct` e 100%), `estourou` (acima de 100%).

---

## `patrimonio`: feita como funções do banco (Fase 3.4)

O painel (`js/patrimonio.js`) chama `patrimonio_resumo(p_cofre)`, `conta_salvar(p_cofre, p_conta)`, `conta_arquivar(p_conta)` e `saldo_informar(p_conta, p_valor, p_data)` via `/rest/v1/rpc`, todas `security invoker`. A foto mensal é gravada por `fin.registrar_patrimonio()` (security definer), agendada no `pg_cron` como `rfn-patrimonio-diario` às 02:55 UTC (23:55 em Brasília). Migration `20261213150105_fase3_patrimonio.sql`.

### (registro) contrato original de `patrimonio`

| `action` | Precisa | Faz |
|---|---|---|
| `resumo` | ler | Contas com saldo atual, total, faturas, dívidas restantes, líquido |
| `serie` | ler | Últimos 12 meses de `fin.patrimonio_mensal` |
| `conta_salvar` | member | Cria/edita conta `{ id?, nome, tipo, banco, emoji, origem_auto? }` |
| `conta_arquivar` | member | `ativa = false` (não apaga histórico) |
| `saldo_informar` | member | `{ conta_id, valor, data? }` (data padrão: hoje) |
| `fechar_mes` | só service role | Grava a foto do mês em `patrimonio_mensal` (rodada mensal) |

**Saída de `resumo`**
```json
{
  "ok": true,
  "contas": [
    { "id": "…", "nome": "BTG", "tipo": "corrente", "saldo": 0,
      "saldo_tipo": "estimado", "base_data": "2026-12-01", "dias_desde_base": 12 }
  ],
  "ativos": 0, "faturas": 0, "dividas_restantes": 0, "liquido": 0,
  "avisos": ["Saldo do Nubank sem atualização há 45 dias"]
}
```
- `saldo_tipo`: `informado` ou `estimado` (só a conta com `origem_auto = "btg"`, ADR 0005).
- `dividas_restantes`: soma de `amount × (parcelas − pagas)` das dívidas do JSON.
- Conta sem nenhum saldo informado aparece com `saldo: null`, e o total avisa que está incompleto.

---

## `avisos`: feita na Fase 3.5

- Configuração: funções do banco `avisos_config_ler(p_cofre)` e `avisos_config_salvar(p_cofre, p_cfg)` (security invoker; só o dono do cofre altera), chamadas pelo painel em Ferramentas › Contas a vencer (`js/avisos.js`).
- Lista: Edge Function `avisos` → `public.avisos_pendentes(p_user, p_registrar)` (security definer, só `service_role` executa).
  - `action: "previa"`: sessão do painel ou token; não registra.
  - `action: "pendentes"`: só token de dispositivo com escopo `avisos:*` ("Apps Script Avisos (Gmail)"); registra em `fin.avisos_enviados`.
- Itens: `tipo` `conta` (todas as contas do mês com `dueDay`, fixas ou não) e `meta`. **Parcelas ficaram de fora**: o app não tem tela de dívidas com data de vencimento (o JSON `debts` está vazio e não tem dia).
- Conta atrasada não entra no e-mail: o aviso é para o que vence de hoje até `dias_antes`.
- Apps Script: `docs/apps-script/avisos.gs` (prévia → envia → registra), gatilho diário às 8h.
- Migration `20261213152414_fase3_avisos.sql`.

### (registro) contrato original de `avisos` (escopo `avisos:*`, chamada pelo Apps Script)

| `action` | Quem chama | Faz |
|---|---|---|
| `config_ler` / `config_salvar` | painel (owner) | Liga/desliga, dias antes, tipos |
| `pendentes` | Apps Script, 1×/dia | Devolve o que vence nos próximos `dias_antes` dias e ainda não foi avisado, e já registra em `avisos_enviados` |

**Saída de `pendentes`**
```json
{
  "ok": true, "data": "2026-12-13",
  "itens": [
    { "cofre": "casa", "tipo": "conta_fixa", "nome": "Luz", "valor": 0, "vence": "2026-12-15", "dias": 2 },
    { "cofre": "pessoal", "tipo": "parcela", "nome": "Notebook", "valor": 0, "vence": "2026-12-16", "parcela": "4/10" },
    { "cofre": "casa", "tipo": "meta", "nome": "Mercado", "pct": 86 }
  ]
}
```
- Conta fixa: vence no `dueDay` do mês; não avisa se já está em `billsPaid[mes]`.
- Se `itens` vier vazio, o Apps Script **não manda e-mail**.
- O e-mail é montado e enviado pelo Apps Script com `MailApp`, para o próprio dono. A função nunca envia e-mail nem altera lançamento, conta ou pagamento.
