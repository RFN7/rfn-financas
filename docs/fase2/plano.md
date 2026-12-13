# RFN Finanças: plano da Fase 2 (arquitetura detalhada)

13/12/2026 · aprovado para começar. Decisões A, B e C respondidas (ver `docs/adr/`).

## O que a Fase 2 é (e o que não é)

Planejamento no papel, mais uma página clicável de teste. **Não mexe no app, no banco nem nas funções.** O que for aprovado aqui é construído na Fase 3.

Decisões do dono que valem para tudo abaixo:
- **Só Supabase + GitHub.** Sem Railway, sem servidor próprio.
- **Prioridade: as finanças do dia a dia.** Investimentos, assistente de IA e educação ficam para depois.
- **4 novidades:** relatório do mês, meta por categoria, patrimônio e saldos, avisos de vencimento.
- **Protótipo:** link privado no Claude (fora do repositório), sem nenhum dado inventado (telas vazias ou com os textos "exemplo" bem marcados como tal).
- Regras do projeto continuam: somente leitura para IA, nenhuma movimentação de dinheiro, nenhuma chave no site ou no GitHub.

## Como é hoje

- Os lançamentos, contas fixas, caixinhas, dívidas e a meta do mês ficam **num único JSON por cofre** (`public.ledger`, uma linha para Casa e outra para Pessoal).
- O painel lê esse JSON e escreve pelo `quickadd`. O BTG entra pelo `btgingest`.
- Não existe cadastro de contas bancárias nem de cartões, então não dá para saber saldo nem patrimônio.
- Não existe aviso nenhum: você só vê uma conta vencendo se abrir o painel.

## Entregas

### 2.1 Decisões registradas (ADRs)
Um arquivo curto por decisão, em `docs/adr/` no repositório:
1. Só Supabase + GitHub (já decidido).
2. **Onde guardar os dados novos** (ver "Decisões para você" abaixo).
3. Como os avisos chegam até você.
4. Como o painel atual convive com as telas novas (nada some até as novas estarem iguais ou melhores).

### 2.2 Desenho do banco (sem aplicar)
Tabelas propostas num schema `fin`, todas com RLS por household, como o `ledger` hoje:

| Tabela | Para quê |
|---|---|
| `fin.contas` | Contas bancárias, cartões e carteiras (nome, tipo, banco, cofre) |
| `fin.saldos` | Saldo informado de cada conta numa data (você atualiza ou vem do extrato) |
| `fin.patrimonio_mensal` | Foto do total no fim de cada mês, para o gráfico de evolução |
| `fin.metas_categoria` | Limite mensal por categoria e cofre |
| `fin.avisos` | Regras de aviso (quantos dias antes, por qual canal) |
| `fin.avisos_enviados` | Registro do que já foi avisado, para não repetir |

Mais uma **visão** `fin.v_lancamentos` que lê os lançamentos de dentro do JSON atual, para os relatórios saírem em SQL sem ainda mexer nos dados de hoje.

### 2.3 Contratos das funções
O que cada função nova recebe e devolve, por escrito, antes de existir:
- `relatorio`: mês e cofre → totais por categoria, comparação com os 3 meses anteriores, maiores variações.
- `metas`: ler e salvar limites por categoria; quanto já foi gasto de cada um.
- `patrimonio`: contas, saldos e a série mensal.
- `avisos`: rodada diária (agendada pelo `pg_cron`) que procura vencimentos e manda o aviso.

### 2.4 Protótipo clicável (link privado no Claude)
Telas novas para navegar no celular, no visual do painel atual:
1. **Relatório do mês:** mês contra a média dos 3 anteriores, por categoria, com setas de subiu e caiu.
2. **Metas por categoria:** barras de quanto já foi gasto do limite, em amarelo a partir de 80% e em vermelho ao estourar.
3. **Patrimônio:** lista de contas e cartões com saldo, total e gráfico de evolução.
4. **Avisos:** ligar e desligar, escolher quantos dias antes.

Sem dado seu e sem número inventado: as telas mostram o estado vazio ("cadastre sua primeira conta") e, onde for preciso mostrar como fica preenchido, valores com o selo **EXEMPLO**.

### 2.5 Plano da Fase 3
Ordem de construção, testes que o CI vai rodar para cada novidade e o que você vai conferir em cada etapa.

## Decisões para você (preciso das respostas antes ou durante a Fase 2)

**A. Onde guardar os dados novos**
- **Recomendado: híbrido.** As coisas novas (contas, saldos, metas, avisos) vão em tabelas de verdade. Os lançamentos continuam no JSON de hoje, lidos por uma visão SQL. Risco baixo, porque nada do que já funciona muda.
- Tudo em tabelas agora: mais organizado, mas obriga a mudar o painel, o `quickadd` e o BTG de uma vez.
- Tudo no JSON: mais rápido, mas relatórios de vários meses e patrimônio ficam difíceis de fazer bem.

**B. Por onde chegam os avisos**
- **Recomendado: e-mail pelo seu próprio Gmail**, enviado pelo Apps Script que já roda o BTG. Sem serviço novo e sem custo.
- Notificação no iPhone pelo ícone do RFN na tela inicial (funciona desde o iOS 16.4). É mais imediato, mas dá mais trabalho e às vezes o iPhone não entrega.
- Os dois.

**C. Saldo das contas**
- **Recomendado: você informa o saldo** de vez em quando (1 toque por conta), e o BTG automático atualiza a conta do BTG.
- Calcular só a partir dos lançamentos (exige um saldo inicial correto e todos os lançamentos sem falha).

## Critério de pronto

- ADRs, desenho do banco e contratos no repositório (só documentos, via PR com CI verde).
- Protótipo aberto e navegado por você no celular.
- **Sua aprovação** do desenho do banco e das telas.

## Duração estimada

2 a 3 dias de trabalho, mais o tempo da sua revisão do protótipo.
