# Relatório de entrega: Fase 3 (finanças do dia a dia)

13/12/2026. Plano em [`docs/fase2/plano-fase3.md`](fase2/plano-fase3.md); decisões em [`docs/adr/`](adr/).

## O que mudou para o dono

| Etapa | Como era | Como ficou | PR |
|---|---|---|---|
| 3.1 Base | Tudo num JSON por cofre | Schema `fin` para os dados novos; lançamentos continuam no JSON, lidos por uma visão | #4 |
| 3.2 Comparativo | Só "mês anterior"; % sem sentido com base negativa ou pequena | Escolha entre mês anterior e **média de 3 meses**; mês atual marcado "até dia N"; % só quando faz sentido | #5 |
| 3.3 Orçamento | Limites salvos só no navegador (Mac e iPhone diferentes) | Limites salvos no servidor, iguais em todos os aparelhos | #6 |
| 3.4 Patrimônio | Não existia | Ferramentas › **Patrimônio**: contas, saldos, faturas, dívidas, líquido; conta do BTG com saldo estimado; foto diária às 23h55 para o gráfico | #7 |
| 3.5 Avisos | Era preciso abrir o app para lembrar | Contas a vencer › **Avisos por e-mail**: um e-mail às 8h pelo Gmail do dono, só quando há algo; prévia no painel | #8 |
| 3.6 Fechamento | — | README, DOCS, CLAUDE.md e RUNBOOK atualizados; este relatório | #9 |

Nada existente foi removido. Todas as telas novas ficam dentro do painel (ADR 0004).

## Como foi conferido

- **Toda migration foi testada antes numa transação desfeita**, com os dados reais e sem deixar rastro (conferido depois de cada teste), e só então aplicada. O arquivo no repositório tem o mesmo conteúdo gravado no Supabase (md5 igual).
- Nos testes do banco:
  - a visão devolveu os mesmos lançamentos do JSON (152 de 152);
  - o saldo estimado do BTG bateu com a conta feita à mão;
  - a janela dos avisos acerta o limite (uma conta a 7 dias não entra com 6 dias de antecedência e entra com 7);
  - nenhum aviso sai duas vezes no mês;
  - outro usuário e acesso anônimo são sempre barrados.
- **Checagem automática (CI)** em todo PR, com 3 checagens obrigatórias:
  - sintaxe e segredos;
  - páginas abrem sem erro;
  - banco fechado para anônimos: agora cobre as tabelas `fin`, 9 funções do banco e a função `avisos`.
- Cada tela foi aberta no navegador com a sessão real antes do merge e de novo no site publicado.
- Verificador de segurança do Supabase: nada novo além de dois avisos que já existiam antes da Fase 3 (tabelas antigas fechadas e sem política; proteção de senha vazada, que não se aplica a login por link mágico).

## Segurança

- Nenhum segredo no repositório. O token novo (`avisos:*`) fica só nas Propriedades do Apps Script e no Chaves do Mac; no banco, só o hash.
- O token dos avisos só serve para a função `avisos` (recusado nas outras).
- Nenhuma funcionalidade paga, transfere ou marca algo sozinha. A função de avisos só lê e registra o que foi avisado.

## O que falta do lado do dono

1. **Avisos:** no Apps Script, autorizar as permissões (enviar e-mail, criar agendamento) e executar `instalarGatilhoAvisos` uma vez. Depois, ligar os avisos no cofre desejado em Contas a vencer.
2. **Patrimônio:** cadastrar as contas reais e informar os saldos (no cofre Pessoal, marcar a conta do BTG como automática).
3. **Orçamento:** cadastrar alguns limites por categoria (também alimentam os avisos de limite).

## Limitações conhecidas

- **Parcelas** não entram nos avisos: o app não guarda data de vencimento de dívidas parceladas.
- **Contas atrasadas** não entram no e-mail; o aviso é para o que vai vencer. A tela Contas a vencer continua mostrando as atrasadas.
- O gráfico do Patrimônio aparece a partir do segundo mês com contas cadastradas.
- Deixar de rodar o Apps Script para tudo junto: BTG e avisos (RUNBOOK §3 e §9).

## Próximos passos possíveis (só com aprovação)

- Aviso também de contas atrasadas, se o dono quiser.
- Tela de dívidas parceladas com data, para entrar nos avisos e no patrimônio.
- Evolução prevista no plano mestre (agentes somente leitura, busca inteligente), em fase própria.
