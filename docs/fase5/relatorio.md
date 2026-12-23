# Relatório da Fase 5: assistente, documentos e relatórios

23/12/2026. Plano: [plano.md](plano.md). Detalhes técnicos: [CLAUDE.md](../../CLAUDE.md) §4.3b, §4.3c, §5 e §9, [RUNBOOK.md](../../RUNBOOK.md) §16–17.

## Como era / como ficou

| | Antes da Fase 5 | Agora |
|---|---|---|
| Perguntar sobre o dinheiro | Abrir tela por tela e somar de cabeça | "Pergunte ao RFN": pergunta em português, resposta com os números das telas, fonte e data |
| Documentos das empresas | Nada | Fatos relevantes, comunicados e proventos das ações (CVM), relatórios dos FIIs (B3) e atas do Copom, coletados toda terça e pesquisáveis; a resposta cita data e link oficial |
| Resumo do mês | Nenhum | Parágrafo escrito no painel e no e-mail do dia 1º, cada número conferido |
| Ficha da empresa | Só a linha da Watchlist | Botão 📄: números do balanço e da B3 (sem IA) + "pontos de atenção" tirados dos documentos oficiais |
| Qualidade da IA | — | Prova automática a cada PR (20 perguntas inventadas, meta 100%) e rodada real sob demanda |
| Claude Code | Não via os dados do app | Servidor MCP somente leitura: "como foi meu mês?" direto no Claude Code, com os mesmos números do painel |

## Etapas

| Etapa | Entrega | PR |
|---|---|---|
| plano | Plano e decisões do dono | #18 |
| 5.1 | Base: schema `ai`, teto mensal em R$, custo de cada chamada, Haiku 5.5 | #19 |
| 5.2 | 9 ferramentas somente leitura | #23 |
| 5.3 | "Pergunte ao RFN" com conferidor de números | #24 |
| 5.4 | Documentos oficiais com busca por palavra e por sentido (+2 ferramentas) | #25 |
| 5.5 | Resumo escrito do mês (painel + e-mail do dia 1º) | #26 |
| 5.6 | Ficha da empresa | #27 |
| 5.7 | Avaliação da IA (CI + rodada real) e detector de recomendação | #28 |
| 5.8 | MCP para o Claude Code, documentação e este relatório | #29 |

## Números reais (23/12/2026)

- **Custo da IA desde 17/12: R$ 0,2239** em 91 chamadas (teto: R$ 60/mês). Por tipo: perguntas R$ 0,0857 (32), avaliação real R$ 0,0963 (42, uma rodada), ficha R$ 0,0230 (9), resumo do mês R$ 0,0188 (7), teste R$ 0,0001 (1). Nenhuma com erro.
- **Documentos:** 141 vigentes (110 da CVM, 27 de FIIs, 4 atas do Copom), 1.924 trechos, todos com vetor de busca. Gemini (grátis) só para esses textos públicos.
- **Avaliação:** parte A (CI) 20 respostas certas aprovadas e 28 erradas barradas, 100% nas quatro notas; parte B (Haiku de verdade) 100% nas quatro notas, 20/20 aprovadas pelo conferidor.
- **MCP:** 11 ferramentas; 6 conferidas com resultado idêntico ao do painel; custo R$ 0.

## Segurança

- **Somente leitura em tudo.** Nenhuma ferramenta grava, move dinheiro ou dá ordem. O detector de recomendação barra "vale a pena comprar", preço-alvo e "compre/venda…" (refaz 1x; se insistir, a resposta some).
- **Sem número inventado.** O conferidor reprova número ou data que não está nos dados; falta de dado vira "dado indisponível".
- **O banco decide quem vê o quê.** Painel e MCP leem pelas mesmas funções, com o RLS do usuário; o MCP só aceita token próprio (`mcp:*`), guardado só no Chaveiro do Mac, revogável na hora.
- **O que vai para fora:** para a Anthropic, só a pergunta e os números que a ferramenta devolveu (sem nome do dono, sem e-mail). Para o Gemini, só texto de documento público e a frase de busca. O banco não guarda texto de pergunta nem de resposta, só tokens e custo.
- Anônimo continua bloqueado (CI todo dia). Chaves só nos Secrets do Supabase/GitHub, nas Propriedades do Apps Script ou no Chaveiro.

## Ficou de fora (de propósito) e pendências

- 58 documentos ficaram de fora da 1ª coleta por causa da cota grátis do Gemini; a coleta de terça tenta de novo sozinha.
- Botão no painel para a avaliação real: não fez falta; roda pelo console (RUNBOOK §17).
- ~~Percentuais com ponto no texto da IA~~: resolvido em 23/12 (`formatoBR` em `_shared/validador.ts`, depois da conferência).
- ~~Números partidos nos trechos antigos~~: resolvido em 23/12 (migration `20261223211300`, 51 trechos, mesmas regras do coletor).
- Compra de ação pelo e-mail do BTG atualizando as cotas sozinha: aguarda o primeiro e-mail real de compra.
- Do dono: revisar os Pix pendentes, preencher o Patrimônio, lançar a renda de dezembro e conferir o primeiro resumo por e-mail em 01/01/2027.
