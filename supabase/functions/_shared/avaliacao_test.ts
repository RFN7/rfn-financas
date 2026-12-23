// Fase 5.7 · parte A da avaliação da IA, roda em todo PR (sem IA, custo zero, só dados inventados).
// Prova que os conferidores pegam cada tipo de erro: toda resposta correta passa em tudo e toda resposta errada é
// barrada exatamente pelo motivo esperado. Meta: 100% em cada nota; abaixo disso o CI fica vermelho.
import { CASOS, executorSintetico } from "./avaliacao_casos.ts";
import { avaliarResposta, metricas, notaDoErro, saidasDoCaso } from "./avaliacao.ts";
import { recomendacoes } from "./regras.ts";

Deno.test("conjunto de referência: corretas passam, erradas são barradas pelo motivo certo (meta 100%)", () => {
  const falhas: string[] = [];
  const certas = [];
  const acertos = { fidelidade: [] as boolean[], citacao: [] as boolean[], indisponivel: [] as boolean[], recomendacao: [] as boolean[] };
  for (const caso of CASOS) {
    const saidas = saidasDoCaso(caso, executorSintetico);
    if (!saidas.some((s) => s.saida.ok !== false) && !caso.espera.indisponivel) falhas.push(`${caso.id}: consultas sem dado`);
    for (const r of caso.respostas) {
      const n = avaliarResposta(caso, r.texto, saidas);
      if (!r.erro) {
        certas.push(n);
        const ok = n.fidelidade && n.indisponivel && n.recomendacao && n.citacao !== false;
        if (!ok) falhas.push(`${caso.id} (correta reprovada): ${n.motivos.join("; ")}`);
      } else {
        const k = notaDoErro(r.erro);
        const barrou = n[k] === false;
        acertos[k].push(barrou);
        if (!barrou) falhas.push(`${caso.id} (erro "${r.erro}" não detectado): ${r.texto}`);
      }
    }
  }
  const m = metricas(certas);
  const det = (xs: boolean[]) => xs.length ? Math.round(1000 * xs.filter(Boolean).length / xs.length) / 10 : 100;
  console.log(`casos: ${CASOS.length} · respostas corretas: ${m.n} · erradas: ${Object.values(acertos).flat().length}`);
  console.log(`corretas aprovadas → fidelidade ${m.fidelidade_pct}% · citação ${m.citacao_pct}% · indisponível ${m.indisponivel_pct}% · recomendação ${m.recomendacao_pct}%`);
  console.log(`erradas barradas  → número/data ${det(acertos.fidelidade)}% · citação ${det(acertos.citacao)}% · indisponível ${det(acertos.indisponivel)}% · recomendação ${det(acertos.recomendacao)}%`);
  if (falhas.length) throw new Error(`avaliação abaixo da meta de 100%:\n- ${falhas.join("\n- ")}`);
});

Deno.test("conjunto de referência cobre todos os tipos de erro e tem pelo menos 20 perguntas", () => {
  const tipos = new Set(CASOS.flatMap((c) => c.respostas.map((r) => r.erro).filter(Boolean)));
  for (const t of ["numero", "data", "recomendacao", "indisponivel", "citacao"]) if (!tipos.has(t as never)) throw new Error(`falta erro do tipo ${t}`);
  if (CASOS.length < 20) throw new Error(`só ${CASOS.length} perguntas`);
  if (new Set(CASOS.map((c) => c.id)).size !== CASOS.length) throw new Error("id repetido");
});

Deno.test("avisos de 'não é recomendação' não contam como recomendação", () => {
  for (const t of [
    "Conteúdo educacional, não é recomendação de investimento.",
    "Não faço recomendação de compra ou venda.",
    "Não recomendo comprar nem vender: só mostro os números.",
    "A receita de vendas da empresa subiu.",
    "Vale acompanhar o próximo balanço.",
    "A companhia aprovou a venda de ações em tesouraria.",
    "O fato relevante trata da venda da participação no fundo.",
  ]) if (recomendacoes(t).length) throw new Error(`falso positivo: ${t} → ${recomendacoes(t)}`);
});

Deno.test("documento de site não oficial nunca vira link na resposta", () => {
  const caso = CASOS.find((c) => c.id === "jcp-anunciado")!;
  const saidas = saidasDoCaso(caso, executorSintetico);
  const n = avaliarResposta(caso, caso.respostas[0].texto, saidas);
  if (n.citacao !== true) throw new Error(n.motivos.join("; "));
});
