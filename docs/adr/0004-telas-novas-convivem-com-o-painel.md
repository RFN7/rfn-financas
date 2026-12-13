# ADR 0004: telas novas convivem com o painel atual

- **Status:** aceita com revisão (13/12/2026, decisão do dono)

## Decisão
- As 4 telas novas entram **dentro do `painel.html`**, com o mesmo login, o mesmo seletor Casa/Pessoal e o mesmo visual, como novos itens no menu.
- O código de cada tela fica em arquivo próprio (`js/relatorio.js`, `js/metas.js`, `js/patrimonio.js`, `js/avisos.js`), carregado pelo painel, para o arquivo principal não crescer mais.
- Nada existente é removido ou muda de lugar.
- Cada tela é publicada separadamente (um PR por tela), com teste no CI e a sua conferência antes do merge.

## Consequências
- Você não precisa aprender outro app nem outro endereço.
- O atalho do iPhone (`gasto.html`) e o `pessoal.html` continuam iguais.

## Revisão de 13/12/2026
Na Fase 3 apareceu que o menu **Ferramentas** do painel já tinha Orçamento por categoria, Comparativo, Contas a vencer e Relatório (texto para WhatsApp/PDF). O dono escolheu **melhorar as existentes** em vez de criar telas paralelas:
- Comparativo: ganha "Média 3 meses" ao lado de "Mês anterior" (feito no próprio painel, com a mesma regra de soma). A função `relatorio` prevista não é necessária.
- Orçamento: os limites saem do `localStorage` (só no aparelho) e passam a `fin.metas_categoria`.
- Contas a vencer: ganha o aviso por e-mail (ADR 0003).
- Patrimônio: tela nova, porque não existe nada parecido.
