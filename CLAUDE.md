# CLAUDE.md — Como trabalhar no RFN Finanças

Leia [DOCS.md](DOCS.md) antes de editar. Este arquivo diz **como** trabalhar aqui sem quebrar nada.

## O que é este projeto
App de finanças pessoais **em produção**, com dados reais do dono. Páginas estáticas no GitHub Pages + Supabase (Auth, Postgres, Edge Functions). Não é mais um Artifact nem usa Firebase: qualquer instrução antiga nesse sentido está obsoleta.

## Regras de segurança (inegociáveis)
1. **Nunca reabrir acesso anônimo** ao banco: nada de política `to anon` no `ledger` nem `grant` para `anon`.
2. **Nunca pôr segredo no código** (chaves de API, tokens, service role). O repositório é **público**. Segredos ficam nos secrets do Supabase ou nas Propriedades do Apps Script.
3. **Não aceitar chave fixa** nas funções (a `x-rfn-key` antiga foi removida); automação usa token de dispositivo.
4. Toda função nova passa por `authorize()` de `supabase/functions/_shared/auth.ts`, com escopo por cofre.
5. Não expor dados pessoais do dono (e-mail, nomes, valores) em arquivos do repositório.
6. Nenhuma funcionalidade pode mover dinheiro, dar ordem de compra/venda ou fazer transferência. Agentes de IA começam **somente leitura**.

## Regras do app que não podem quebrar
Ver DOCS §5: vírgula decimal, "vazio nunca vence dado real", carimbo monotônico `updatedAt`, saneamento antes de desenhar, importação sem duplicar, editar/excluir inline.

## Banco
- Mudança de estrutura = **migration nova** em `supabase/migrations/AAAAMMDDHHMMSS_nome.sql`. Nunca editar ou renumerar migration aplicada.
- O app só faz `SELECT` e `UPDATE` no `ledger` (sem INSERT). Gravações complexas passam pelas funções.
- Antes de mudança arriscada: conferir `ledger_history` (backup automático de cada alteração).
- Dados novos ficam no schema `fin` (ADR 0002), que **não** é exposto na API: o painel acessa por função do banco em `public`, `security invoker`, com `revoke` de `public/anon` e `grant` só a `authenticated`. Função `security definer` só para o servidor (`service_role`/`pg_cron`).
- Toda migration é testada antes numa transação desfeita (`begin; ...; raise exception`), depois aplicada; o arquivo recebe a versão gravada no Supabase e o mesmo conteúdo (conferir o md5).
- Toda função nova do banco ou Edge Function entra na checagem "Banco fechado para anônimos" do CI.

## Fluxo de trabalho
- Ramo + pull request; a checagem automática (CI) precisa ficar verde.
- Mostrar ao dono **como é hoje e como fica** e só implementar após aprovação.
- Testar no navegador com a sessão real antes de dizer que funciona; nunca gravar dado de teste sem apagar depois.
- Funções: publicar com `scripts/deploy-functions.sh` a partir do repositório.
- Telas novas: código em arquivo próprio em `js/` (ADR 0004), ligado ao menu Ferramentas do painel.

## Estilo
Português do Brasil; tema escuro com vermelho neon (marca RFN); sem dependências novas nas páginas sem necessidade.
