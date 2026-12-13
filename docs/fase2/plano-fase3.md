# Plano da Fase 3 (construção)

**Situação em 13/12/2026: concluída** (PRs #4 a #8 e o fechamento). Falta só o passo do dono no Apps Script dos avisos (autorizar e criar o gatilho) e cadastrar contas/limites reais.

Um PR por etapa, com CI verde e a sua conferência antes do merge. Nada existente é removido.

| Etapa | O que entra | Teste no CI | O que você confere |
|---|---|---|---|
| 3.1 Base | Migration do schema `fin` (de `schema_fin.sql`), visão `v_lancamentos` | Anônimo não lê nada de `fin`; a visão devolve o mesmo nº de lançamentos que o JSON | Nada muda no painel |
| 3.2 Comparativo | "Média 3 meses" no Comparativo existente | Página abre sem erro | Números batem com o que você conhece |
| 3.3 Orçamento no servidor | Função `metas` + Orçamento existente salvando nela | Estados ok/perto/estourou com dados de teste do próprio CI | Cadastrar 2 ou 3 metas reais |
| 3.4 Patrimônio | Função `patrimonio` + tela de contas e saldos | Cálculo do saldo estimado do BTG e do líquido | Cadastrar suas contas e informar os saldos |
| 3.5 Avisos | Função `avisos` + ajustes dentro de Contas a vencer + gatilho diário no Apps Script + token `avisos:*` | Não avisa duas vezes; não avisa conta já paga | Receber o primeiro e-mail de teste |
| 3.6 Fechamento | RUNBOOK (avisos e patrimônio), DOCS atualizados | — | Relatório de entrega |

Testes do CI usam dados criados pelo próprio teste e descartados no fim, nunca os seus.
