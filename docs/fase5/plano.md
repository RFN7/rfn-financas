# Fase 5: Assistente, RAG e relatórios (plano aprovado)

**Andamento (16/12/2026):** 5.1 feita (PR #19, modelo já trocado para Haiku 5.5 no banco). **O dono aprovou o Haiku 5.5 (~R$ 2/mês) e decidiu deixar o assistente (5.2 em diante e a chave da Anthropic) para o final do projeto.** Até lá: sem chave, nenhuma chamada e custo zero.

**Andamento (17/12/2026):** o dono pediu para seguir. Chave salva no Supabase e teste real OK (custo R$ 0,0001). **5.2 feita:** 3 consultas novas no banco (`resumo_mes`, `contas_mes`, `caixinhas_resumo`) e 9 ferramentas somente leitura em `supabase/functions/_shared/ferramentas.ts` (resumo do mês, gastos por categoria, maiores gastos, contas do mês, caixinhas, patrimônio, indicadores, Tesouro, ações e fundos). Conferidas uma a uma pela ação `ferramenta` do `assistente`, sem IA: ganhos, gastos e caixinhas iguais ao painel. **5.3 feita (17/12/2026):** a pergunta digitada no "🤖 Assistente RFN" vai para a IA (action `pergunta` do `assistente`), que usa só as 9 ferramentas com a sessão do dono. O conferidor em código (`_shared/validador.ts`, com testes) checa cada número e data; reprovou, a IA refaz uma vez; reprovou de novo, o painel mostra só os dados das consultas. Fontes clicáveis; histórico só no aparelho (o servidor não guarda pergunta nem resposta). Os botões rápidos seguem locais e grátis. Teste real: 6 perguntas (gasto do mês, maior gasto, PETR4 x alerta, previsão de janeiro → "não tem previsão", pedido de transferência → recusado, caixinhas), todas conferidas, R$ 0,02 no total (~R$ 0,003 por pergunta). Próxima: 5.4 (RAG de documentos públicos).

**5.4 feita (17/12/2026):** schema `docs` (documentos com versão, hash e situação "vigente/substituído"; trechos com vetor de 768 dimensões + índice de palavras em português; HNSW e GIN; leitura só logado). Coleta semanal (terça 9h, `.github/workflows/docs.yml` + `scripts/docs_coleta.py`, com testes): CVM (fatos relevantes, comunicados, avisos aos acionistas e proventos das ações da Watchlist, últimos 6 meses), B3 Fundos.NET (fatos relevantes, comunicados, rendimentos e relatório gerencial dos FIIs da Watchlist) e as 4 últimas atas do Copom. Embeddings na `mktingest` com o Gemini (só texto público). Busca híbrida (`docs_buscar`: vetor + palavra-chave, fusão RRF) e lista dos últimos (`docs_recentes`). O assistente ganhou `buscar_documentos` e `documentos_recentes`; a resposta traz os links oficiais e o aviso "conteúdo educacional". O conferidor passou a aceitar números e datas escritos nos trechos (inclusive números que a extração do PDF quebrou, ex.: "R$ 0, 2317"). Teste real: Petrobras 3T26 (R$ 15,30 bilhões, parcelas em 22/02 e 22/03/2027), HGLG11 (R$ 1,17 por cota de novembro, pago em 14/12), última ata do Copom (Selic mantida), Vale (fora da Watchlist → "não encontrei"), gasto do mês (R$ 2.945,65, igual ao painel): todas conferidas, R$ 0,004 a R$ 0,013 por pergunta. Primeira carga: a cota grátis do Gemini deixa a coleta lenta (~1 documento por minuto); cada rodada para sozinha em 35 minutos e a próxima continua. Próxima: 5.5 (resumo escrito do mês).

**5.5 feita (17/12/2026):** `public.resumo_dados` (só o servidor chama) junta os números das telas Relatório, Contas e Caixinhas de cada cofre do usuário, sem descrição de lançamento. `_shared/resumo.ts`: a IA escreve um parágrafo sem ferramentas e sem contas novas; o conferidor checa cada número (agora também quantidade por extenso, ex.: "nove contas"); reprovou, refaz uma vez; reprovou de novo, o texto some e ficam os números. Cofre sem lançamento não chama a IA. Painel: o "📤 Relatório do mês" mostra o resumo em cima dos números e o leva no WhatsApp/PDF (guardado só na aba). E-mail: `avisos` ganhou `resumo_mensal` (mês anterior) e o Apps Script (`docs/apps-script/avisos.gs`) manda "RFN Finanças: resumo de <mês>" no dia 1º, uma vez por mês. Teste real: dezembro do cofre pessoal (ganhos R$ 1.781,00, gastos R$ 2.945,65, média de 3 meses R$ 3.907,61, iguais ao painel) e novembro para o e-mail; 5 resumos custaram R$ 0,0126 no total (~R$ 0,002–0,006 cada). Próxima: 5.6.

**5.6 feita (17/12/2026):** botão 📄 em cada ativo da Watchlist abre a ficha (`js/ficha.js`). Números e documentos vêm de `public.ficha_empresa` (security invoker; reaproveita `watchlist_listar` e `docs_recentes`, acrescenta lucro, receita e dívida do balanço anual; só abre ativo da Watchlist do cofre; anônimo bloqueado), sem IA e sem custo. "Pontos de atenção": `assistente` action `ficha` (`_shared/ficha.ts`), 2 a 4 frases marcadas como opinião, sem quantidade nem posição do dono, conferidas número a número; reprovou duas vezes, o bloco some. Limitações sempre visíveis. Teste real: PETR4 (P/L 4,55, P/VP 1,21, lucro R$ 110,13 bi, iguais à Watchlist), BBAS3 (banco: margem e dívida "não se aplica") e HGLG11 (FII: sem múltiplos, rendimento de R$ 1,17 pelo aviso aos cotistas), todos conferidos; fora da Watchlist 404, sem login 401; 7 chamadas, R$ 0,0179 no total (~R$ 0,003 por ficha). Próxima: 5.7.

**5.7 feita (23/12/2026):** avaliação da IA em duas partes, só com dados **inventados** (cofre fictício "teste", ativos TSTE3/FICT11; `_shared/avaliacao_casos.ts`), nada gravado nem lido do cofre real. **Parte A (todo PR, R$ 0):** 20 perguntas de referência com respostas certas e erradas escritas à mão; o CI exige 100% em quatro notas: fidelidade numérica (número ou data fora dos dados, conta nova), citação (data do documento + link oficial; site não oficial nunca vira link), "dado indisponível" (dito só quando falta o dado) e recomendação/ordem barrada (`_shared/regras.ts`: "vale a pena comprar", preço-alvo, "compre…", "comprei…"; avisos como "não é recomendação" não contam). Resultado: 20 corretas aprovadas, 28 erradas barradas, 100% em tudo. A parte A achou 2 falhas reais, já corrigidas: "em 30 dias" era rejeitado na resposta ao vivo (a ferramenta `acoes_e_fundos` agora traz a janela de 30 dias) e "Compre" com maiúscula escapava. O detector de recomendação passou a reprovar também a resposta ao vivo (pergunta e ficha: refaz uma vez, depois some). **Parte B (só quando a IA ou as instruções mudarem):** `assistente` action `avaliacao` roda as mesmas 20 perguntas no Haiku pelo fluxo real do "Pergunte ao RFN", com as ferramentas trocadas pelos dados inventados; só o dono, 1 vez a cada 10 min, custo no teto (tipo `avaliacao`), notas em `ai.avaliacoes` (action `avaliacoes` lista). 1ª rodada: fidelidade, citação, indisponível e recomendação 100%, 20/20 aprovadas pelo conferidor (4 precisaram de uma correção), 42 chamadas, R$ 0,0963, 22 s. Como rodar: no painel logado, console → `RFN.fetch(SB+'/functions/v1/assistente',{method:'POST',headers:{'content-type':'application/json'},body:'{"action":"avaliacao"}'}).then(r=>r.json())`. Se alguma nota cair abaixo de 100%, considerar subir o modelo (decisão 1).

**5.8 feita (23/12/2026), Fase 5 concluída:** Edge Function `mcp` (MCP por HTTP, somente leitura) entrega ao Claude Code as 11 ferramentas do "Pergunte ao RFN" com o cofre como parâmetro. Só aceita token de dispositivo com escopo `mcp:*` (o banco guarda só o SHA-256; o token fica só no Chaveiro do Mac e o Claude Code lê por `headersHelper`). Cada ferramenta roda a mesma função do banco como o dono do token (papel `authenticated` + `request.jwt.claims`, lista fechada, valores só como parâmetro), então o RLS é o mesmo do painel. Sem IA, custo zero. Testes ao vivo: 6 ferramentas devolveram exatamente o mesmo que o painel (hash igual); Claude Code listou as 11 e chamou `indicadores` (Selic conferida no banco); token revogado → 401, escopo errado → 403, sem token → 401, cofre de que não é membro → recusado, identidade estranha no banco → "sem acesso a este cofre". O plano previa escopo `mcp:read`; ficou `mcp:*` porque é o formato que o `authorize` aceita (`<função>:<cofre>`) e o MCP não tem escrita. Relatório: [relatorio.md](relatorio.md).

**Decisões do dono (16/12/2026, revisadas: "a forma mais barata, com segurança"):**
1. **IA do assistente: Claude Haiku 5.5** (`claude-haiku-5-5`, esforço baixo), pela API da Anthropic, que **não usa os dados enviados para treinar**. Custa ~R$ 0,01–0,02 por pergunta (~R$ 1–2 por mês). Se a avaliação (5.3/5.7) mostrar erro de número que o validador não pegue, sobe para o Opus 5.5 (R$ 0,30–0,50 por pergunta), trocando só `ai.config.modelo`.
2. **Gemini grátis fica fora dos dados pessoais**: no plano grátis o Google pode usar o que recebe para melhorar os produtos e pessoas podem revisar. Continua só onde já está (leitura de fatura) e nos embeddings de documentos **públicos** da 5.4.
3. **Minimização de dados** (vale para qualquer modelo): o assistente recebe só o resultado das ferramentas (totais, categorias, datas), nunca o JSON inteiro do cofre, e-mail, nomes de terceiros ou descrições livres dos lançamentos que não sejam necessárias para a pergunta.
4. **Teto mensal: R$ 60** (trava de segurança; com o Haiku o gasto esperado é bem menor). Atingiu, o assistente para e avisa. Segunda trava: limite de gasto no Console da Anthropic.
5. **Ordem:** 5.1 → 5.3 primeiro, depois 5.4. **Resumo do mês no e-mail do dia 1º:** sim.

Câmbio de referência: US$ 1 = R$ 5,77 (PTAX 16/12/2026). Custo real medido na 5.1 antes de liberar. Só gasta quando alguém pergunta (ou no resumo do dia 1º).

## Como é hoje / como fica

| | Hoje (fim da Fase 4) | Depois da Fase 5 |
|---|---|---|
| Perguntar algo | Você abre cada tela (Relatório, Orçamento, Patrimônio, Watchlist) e junta as informações sozinho | **"Pergunte ao RFN"** no painel: "quanto gastei com mercado em novembro comparado à média?", "como está meu patrimônio contra o CDI?". A resposta traz os números **com fonte e data** |
| Origem dos números | Telas calculam no banco | O assistente **só usa as mesmas funções do banco** (ferramentas). Ele nunca faz conta "de cabeça" e, se a ferramenta não traz o dado, responde **"dado indisponível"** |
| Documentos | Nenhum (só números da CVM/B3/BCB) | Busca em **documentos oficiais** (fatos relevantes e comunicados da CVM das empresas da Watchlist, atas do Copom) com **citação do trecho e link** |
| Relatórios | Relatório do mês com números | + **resumo escrito do mês** (o que mudou, onde estourou a meta, o que vence), gerado em cima dos números já calculados, e **ficha da empresa** (versão enxuta do relatório de 20 seções) |
| Uso pelo Claude | Não existe | **Servidor MCP `rfn` somente leitura**: o Claude/Claude Code consulta seus dados pelo mesmo conjunto de ferramentas, com token próprio |
| Qualidade | — | Conjunto de perguntas de teste rodando no CI: todo número da resposta tem que existir na saída de uma ferramenta |

Continua valendo: **nada move dinheiro**, nada de recomendação de compra/venda, tudo **somente leitura**. Toda resposta de mercado termina com o aviso "conteúdo educacional, não é recomendação".

## Arquitetura

```
painel ── sessão ──▶ Edge Function pergunta ──▶ LLM (com ferramentas)
                          │  chama só ferramentas (rpc security invoker, RLS do seu cofre)
                          │  validador: todo número citado veio de uma ferramenta?
                          └─▶ ai.execucoes / ai.passos (custo, tempo, ferramentas, fontes)
GitHub Actions (semanal) ─▶ baixa documentos oficiais ─▶ trechos + embeddings ─▶ mktingest ─▶ docs.*
Claude / Claude Code ── token mcp:read ──▶ Edge Function mcp (mesmas ferramentas, só leitura)
```

- **Um agente com ferramentas, não dez.** O plano mestre previa um "Chief Analyst" com 10 especialistas. Aqui o começo é **um assistente** com ferramentas bem definidas; especialistas só entram se a avaliação (5.7) mostrar ganho medido.
- **Validador determinístico** (código, não IA): confere números e datas da resposta contra a saída das ferramentas. Se reprovar, a resposta volta uma vez para correção e, se reprovar de novo, mostra só os dados das ferramentas.
- **Dados pessoais não viram embedding.** O RAG indexa só documentos **públicos**. Os seus lançamentos vão para o LLM apenas como resultado de ferramenta, na hora da pergunta, e não ficam guardados no provedor além do que os termos dele preveem (conferir na 5.1).
- **GraphRAG fica fora** desta fase. No máximo um grafo simples e sem IA (empresa ↔ setor ↔ ativo da watchlist), se a 5.7 mostrar perguntas que o RAG comum erra.

## Etapas (um PR cada, CI verde e sua conferência)

| Etapa | O que entra | Teste |
|---|---|---|
| 5.1 Base `ai` + camada de LLM | Schema `ai` (execuções, passos, custo, avaliações), fechado para anônimo como `fin`/`mkt`. `_shared/llm.ts`: uma interface só para o provedor escolhido (abaixo). **Teto de gasto mensal** no banco: passou, o assistente responde "limite do mês atingido" | Chamada de teste registra tokens e custo; teto bloqueia |
| 5.2 Ferramentas | Catálogo de ferramentas somente leitura em cima das funções que já existem: resumo do mês, gastos por categoria, metas, contas a vencer, patrimônio, indicadores, Tesouro, watchlist/fundamentos. Cada uma devolve `{valor, unidade, fonte, data}` | Cada ferramenta = mesmo número da tela correspondente |
| 5.3 "Pergunte ao RFN" | Edge Function `pergunta` (sessão do usuário, `authorize()`), validador, tela no painel com fontes clicáveis e histórico | 20 perguntas reais conferidas à mão; pergunta sem dado responde "dado indisponível" |
| 5.4 RAG de documentos públicos | Schema `docs` (documentos com hash/versão/validade, trechos com `vector` + `tsvector`, índices HNSW e GIN). Coleta semanal no GitHub Actions: CVM IPE (fatos relevantes/comunicados) das empresas da Watchlist + atas do Copom. Busca híbrida (vetor + palavra-chave, fusão RRF) | Resposta cita o trecho e a página certos; documento antigo marcado "substituído" |
| 5.5 Resumo escrito do mês | Texto curto gerado em cima do Relatório do mês (números das ferramentas, nunca inventados), no painel e opcionalmente no e-mail das 8h do dia 1º | Todo número do texto bate com o Relatório |
| 5.6 Ficha da empresa | Relatório enxuto por ação da Watchlist: cotação, múltiplos (4.6), fatos relevantes recentes (5.4), "pontos de atenção" marcados como opinião, seção "limitações" obrigatória | Sem campo sem fonte; aviso presente |
| 5.7 Avaliação no CI | Conjunto de perguntas de referência (sem dados pessoais no repositório: o teste roda com dados sintéticos isolados, nunca gravados em produção). Métricas: fidelidade numérica (meta 100%), acerto de citação, taxa de "dado indisponível" correto | CI falha se a fidelidade cair |
| 5.8 MCP + fechamento | Edge Function `mcp` (MCP por HTTP) com as ferramentas da 5.2, token de dispositivo escopo `mcp:read`; CLAUDE.md, RUNBOOK e relatório da fase | Claude Code lista e chama as ferramentas; token revogado → 403 |

## Segurança e custos

- Nada de chave no código: chave do LLM só em Secret do Supabase; tokens novos (`mcp:read`) só com hash no banco e cópia no Keychain.
- Ferramentas são funções `security invoker`: o assistente enxerga **exatamente** o que você enxerga, nada além (RLS por cofre).
- Prompt do sistema proíbe recomendação e ordens; o validador e o aviso fixo garantem isso no texto final.
- Custo: Supabase e GitHub continuam no plano grátis. O LLM tem **custo por uso**: na 5.1 eu meço o gasto real por pergunta e mostro a você antes de liberar. O teto mensal impede surpresa.

## Dúvidas para você decidir

1. **Provedor de IA do assistente:**
   (a) **Gemini**, que já está no projeto (chave `GEMINI_API_KEY`). Custo zero ou baixo no plano grátis, mas no plano grátis o Google pode usar o que é enviado para melhorar os produtos dele, e são dados financeiros seus.
   (b) **Claude (API da Anthropic)**. Você cria a conta e a chave no console; custo por uso, com o teto acima.
   (c) Os dois atrás da mesma interface (Claude no assistente, Gemini continua só na leitura de fatura).
2. **Embeddings** (só documentos públicos): usar o modelo de embeddings do Gemini (recomendado, pois só passa documento público) ou outro provedor.
3. **Teto de gasto mensal** com IA (sugestão: começar baixo e subir se precisar).
4. **Ordem:** começar pelo assistente com seus dados (5.1→5.3, recomendado) ou pelos documentos (5.4).
5. Resumo do mês também no e-mail do dia 1º? (sim/não)
