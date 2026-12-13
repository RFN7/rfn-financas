# ADR 0005: saldo informado pelo dono, conta do BTG estimada automaticamente

- **Status:** aceita (13/12/2026, decisão do dono)

## Contexto
Não há conexão com banco (e o projeto proíbe simular uma). Os e-mails do BTG trazem cada Pix/débito, mas não o saldo.

## Decisão
- Cada conta tem saldos **informados** pelo dono (1 toque: "saldo hoje = R$ X"), guardados em `fin.saldos` com a data.
- Para a conta marcada como BTG, o app mostra um **saldo estimado** = último saldo informado − saídas + entradas com `src = "btg"` lançadas depois daquela data. A tela sempre mostra "estimado desde dd/mm".
- Cartão de crédito: o saldo é o valor da fatura em aberto, informado.
- Patrimônio = soma das contas − faturas em aberto − parcelas restantes das dívidas cadastradas.
- No fim de cada mês, uma foto do total vai para `fin.patrimonio_mensal` (para o gráfico de evolução).

## Consequências
- Nenhum número inventado: todo saldo tem origem e data.
- O saldo estimado do BTG só é bom se o BTG automático não perder e-mails; a tela pede um saldo novo quando o último tiver mais de 30 dias.
