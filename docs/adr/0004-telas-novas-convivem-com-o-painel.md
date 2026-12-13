# ADR 0004: telas novas convivem com o painel atual

- **Status:** proposta (aprovar junto com o protótipo)

## Decisão
- As 4 telas novas entram **dentro do `painel.html`**, com o mesmo login, o mesmo seletor Casa/Pessoal e o mesmo visual, como novos itens no menu.
- O código de cada tela fica em arquivo próprio (`js/relatorio.js`, `js/metas.js`, `js/patrimonio.js`, `js/avisos.js`), carregado pelo painel, para o arquivo principal não crescer mais.
- Nada existente é removido ou muda de lugar.
- Cada tela é publicada separadamente (um PR por tela), com teste no CI e a sua conferência antes do merge.

## Consequências
- Você não precisa aprender outro app nem outro endereço.
- O atalho do iPhone (`gasto.html`) e o `pessoal.html` continuam iguais.
