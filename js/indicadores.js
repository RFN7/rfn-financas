// Indicadores (Fase 4.2): Selic, CDI, IPCA e poupança do Banco Central, com selo de fonte em cada número.
// Dados: public.indicadores_resumo() (coletados 2x/dia pelo banco direto da API do SGS/BCB).
// Só leitura. Usa do painel: SB, RFN, toast. Expõe window.RFNind.{open, resumo}.
(function () {
  "use strict";
  var cache = null, cacheEm = 0;
  var pct = function (v, casas) { return v == null ? "—" : Number(v).toLocaleString("pt-BR", { minimumFractionDigits: casas == null ? 2 : casas, maximumFractionDigits: casas == null ? 2 : casas }) + "%"; };
  var dma = function (d) { return d ? d.slice(8, 10) + "/" + d.slice(5, 7) + "/" + d.slice(0, 4) : ""; };
  var MES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  var mesAno = function (d) { return d ? MES[+d.slice(5, 7) - 1] + "/" + d.slice(2, 4) : ""; };

  async function resumo(forcar) {
    if (!forcar && cache && Date.now() - cacheEm < 10 * 60 * 1000) return cache;
    var r = await RFN.fetch(SB + "/rest/v1/rpc/indicadores_resumo", { method: "POST", body: "{}" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    cache = await r.json(); cacheEm = Date.now();
    return cache;
  }

  async function tesouro() {
    var r = await RFN.fetch(SB + "/rest/v1/rpc/tesouro_resumo", { method: "POST", body: "{}" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r.json();
  }

  // Como o Tesouro chama a rentabilidade de cada família de título.
  function taxaTxt(tipo, taxa) {
    if (taxa == null) return "só resgate";
    var t = pct(taxa);
    if (/Selic/.test(tipo)) return "Selic + " + t;
    if (/IGPM/.test(tipo)) return "IGP-M + " + t;
    if (/Prefixado/.test(tipo)) return t + " a.a.";
    return "IPCA + " + t;
  }
  var brl = function (v) { return v == null ? "—" : Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }); };

  function secaoTesouro(t) {
    if (!t || !t.data || !t.titulos.length) return "";
    var grupos = {}, ordem = [];
    t.titulos.forEach(function (x) { if (!grupos[x.tipo]) { grupos[x.tipo] = []; ordem.push(x.tipo); } grupos[x.tipo].push(x); });
    var h = '<div style="background:var(--panel2);border:1px solid var(--bd);border-radius:14px;padding:12px 14px;margin-bottom:10px">' +
      '<div style="font-size:11px;color:var(--mut)">Tesouro Direto</div>' +
      '<div style="font-size:11px;color:var(--mut);margin:2px 0 8px;line-height:1.45">Taxa para quem compra hoje e preço de 1 título (compra / resgate). Variação = preço de resgate sobre o dia anterior.</div>';
    ordem.forEach(function (tipo) {
      var tx = grupos[tipo].map(function (x) { return x.taxa_compra; }).filter(function (v) { return v != null; });
      var faixa = tx.length ? (Math.min.apply(null, tx) === Math.max.apply(null, tx) ? taxaTxt(tipo, tx[0]) : taxaTxt(tipo, Math.min.apply(null, tx)) + " a " + pct(Math.max.apply(null, tx))) : "só resgate";
      h += '<details style="border-top:1px solid var(--bd);padding:6px 0"><summary style="cursor:pointer;font-size:12px;display:flex;justify-content:space-between;gap:8px">' +
        "<b>" + tipo.replace(/^Tesouro /, "") + '</b><span style="color:var(--mut);font-family:ui-monospace,monospace;font-size:11px">' + faixa + " · " + grupos[tipo].length + "</span></summary>";
      grupos[tipo].forEach(function (x) {
        var v = x.var_dia_pct;
        h += '<div style="display:flex;gap:8px;font-size:11.5px;line-height:1.8;font-family:ui-monospace,monospace">' +
          '<span style="width:38px;color:var(--mut)">' + x.vencimento.slice(0, 4) + "</span>" +
          '<span style="flex:1">' + taxaTxt(tipo, x.taxa_compra) + "</span>" +
          '<span style="text-align:right">' + brl(x.pu_compra != null ? x.pu_compra : x.pu_venda) + "</span>" +
          '<span style="width:58px;text-align:right;color:' + (v == null ? "var(--mut)" : v < 0 ? "var(--neg)" : "var(--a1)") + '">' +
          (v == null ? "" : (v >= 0 ? "+" : "") + pct(v)) + "</span></div>";
      });
      h += "</details>";
    });
    h += '<div style="font-size:10px;color:var(--mut);margin-top:6px">Fonte: ' + t.fonte + " · preços de " + dma(t.data) +
      (t.data_anterior ? " (variação sobre " + dma(t.data_anterior) + ")" : "") + "</div></div>";
    return h;
  }

  var ov = document.createElement("div");
  ov.className = "modal"; ov.id = "indSheet";
  ov.innerHTML = '<div class="sheet" style="max-width:440px"><div class="sheet-h"><span>🏛️ Indicadores</span><button id="indClose" aria-label="Fechar">✕</button></div><div id="indBody"></div></div>';
  document.body.appendChild(ov);
  var body = ov.querySelector("#indBody");
  ov.querySelector("#indClose").onclick = function () { ov.classList.remove("show"); };
  ov.addEventListener("click", function (ev) { if (ev.target === ov) ov.classList.remove("show"); });

  function selo(o, extra) {
    return '<div style="font-size:10px;color:var(--mut);margin-top:6px">Fonte: ' + o.fonte + " · série " + o.fonte_codigo + " · dado de " + dma(o.data) + (extra || "") + "</div>";
  }
  function card(titulo, grande, linhas, expl, seloHtml) {
    return '<div style="background:var(--panel2);border:1px solid var(--bd);border-radius:14px;padding:12px 14px;margin-bottom:10px">' +
      '<div style="font-size:11px;color:var(--mut)">' + titulo + "</div>" +
      '<div style="font-size:24px;font-weight:800;font-family:ui-monospace,monospace;margin:2px 0 4px">' + grande + "</div>" +
      (linhas ? '<div style="font-size:12px;line-height:1.7">' + linhas + "</div>" : "") +
      (expl ? '<div style="font-size:11px;color:var(--mut);margin-top:4px;line-height:1.45">' + expl + "</div>" : "") + seloHtml + "</div>";
  }

  function quando(iso) {
    return new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  }

  // Fase 4.8: saúde das coletas automáticas (fin.coletas_saude, via indicadores_resumo.saude).
  function secaoSaude(lista) {
    if (!Array.isArray(lista) || !lista.length) return "";
    var ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
    var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (ch) { return ESC[ch]; }); };
    var ruins = 0;
    var linhas = lista.map(function (f) {
      var ok = f.status === "ok";
      if (!ok) ruins++;
      var txt = f.status === "ok" ? "ok · última em " + quando(f.ultima_ok)
        : f.status === "falhou" ? "⚠️ última tentativa falhou (" + quando(f.ultima) + ")" + (f.ultima_ok ? " · última boa: " + quando(f.ultima_ok) : "")
        : f.status === "atrasada" ? "⚠️ atrasada · última em " + quando(f.ultima_ok)
        : "⚠️ ainda não rodou com sucesso";
      return '<div style="display:flex;justify-content:space-between;gap:8px;padding:3px 0;border-top:1px solid var(--line, rgba(127,127,127,.15))">' +
        "<span>" + (ok ? "✅ " : "") + esc(f.nome) + '<br><small style="color:var(--mut)">' + esc(f.quando) + "</small></span>" +
        '<span style="text-align:right;color:' + (ok ? "var(--mut)" : "var(--warn)") + '">' + esc(txt) + "</span></div>";
    }).join("");
    return '<details class="rfn-saude"' + (ruins ? " open" : "") + ' style="font-size:11.5px;margin:10px 0 6px;padding:8px 10px;border-radius:10px;background:var(--card2, rgba(127,127,127,.06))">' +
      '<summary style="cursor:pointer;font-weight:600">' + (ruins ? "⚠️ " + ruins + (ruins === 1 ? " coleta com problema" : " coletas com problema") : "✅ Coletas automáticas em dia") + "</summary>" +
      '<div style="margin-top:6px;line-height:1.35">' + linhas + "</div>" +
      '<div style="font-size:10.5px;color:var(--mut);margin-top:6px">Se uma coleta falha, os números dela ficam parados na última data mostrada (nunca inventados). O aviso também vai no e-mail das 8h.</div></details>';
  }

  async function abrir() {
    ov.classList.add("show");
    body.innerHTML = '<div style="color:var(--mut);font-size:12.5px;text-align:center;padding:20px 0">Carregando…</div>';
    var d, tes = null;
    try { tes = await tesouro(); } catch (e) { tes = null; }
    try { d = await resumo(true); }
    catch (e) { body.innerHTML = '<div style="color:var(--neg);font-size:12.5px;text-align:center;padding:20px 0">Não consegui carregar os indicadores.</div>'; return; }
    var h = "";
    if (!d.selic_meta && !d.cdi && !d.ipca) {
      body.innerHTML = '<div style="color:var(--mut);font-size:12.5px;text-align:center;padding:20px 0">Ainda sem dados coletados. A coleta roda às 7h e às 19h.</div>';
      return;
    }
    if (d.selic_meta) h += card("Selic meta (Copom)", pct(d.selic_meta.valor) + ' <small style="font-size:12px;color:var(--mut)">ao ano</small>',
      d.selic ? "Selic efetiva: " + pct(d.selic.valor) + " ao ano" : "",
      "Juro básico da economia, definido pelo Copom. Puxa o rendimento de CDB, Tesouro Selic e da poupança.", selo(d.selic_meta));
    if (d.cdi_anual) h += card("CDI", pct(d.cdi_anual.valor) + ' <small style="font-size:12px;color:var(--mut)">ao ano</small>',
      (d.cdi_mes ? "No mês: <b>" + pct(d.cdi_mes.pct) + "</b> (" + d.cdi_mes.dias_uteis + " dias úteis, até " + dma(d.cdi_mes.ate).slice(0, 5) + ")<br>" : "") +
      (d.cdi_12m ? "Últimos 12 meses: <b>" + pct(d.cdi_12m.pct) + "</b>" : ""),
      "Referência de CDB, LCI/LCA e caixinhas: \"100% do CDI\" rende isto (antes do IR).",
      selo(d.cdi_anual, " · acumulados calculados aqui com a taxa diária (série 12)"));
    if (d.ipca) h += card("IPCA (inflação oficial)", pct(d.ipca.valor) + ' <small style="font-size:12px;color:var(--mut)">em ' + mesAno(d.ipca.data) + "</small>",
      (d.ipca_12m ? "12 meses: <b>" + pct(d.ipca_12m.valor) + "</b><br>" : "") + (d.ipca_ano ? "No ano (" + d.ipca_ano.meses + " meses): <b>" + pct(d.ipca_ano.pct) + "</b>" : ""),
      "Quanto os preços subiram. Investimento que rende menos que isto perde poder de compra.", selo(d.ipca));
    if (d.cdi_12m && d.ipca_12m) {
      var real = ((1 + d.cdi_12m.pct / 100) / (1 + d.ipca_12m.valor / 100) - 1) * 100;
      h += card("Juro real (CDI − inflação, 12 meses)", pct(real), "",
        "Quanto 100% do CDI rendeu acima da inflação no período, antes do IR.",
        '<div style="font-size:10px;color:var(--mut);margin-top:6px">Calculado: (1 + CDI 12m) ÷ (1 + IPCA 12m) − 1, com os dados acima.</div>');
    }
    if (d.poupanca) h += card("Poupança", pct(d.poupanca.valor, 4) + ' <small style="font-size:12px;color:var(--mut)">em 1 mês</small>', "",
      "Rendimento de quem tem aniversário em " + dma(d.poupanca.data).slice(0, 5) + " (até " + dma(d.poupanca.data_fim).slice(0, 5) + "). Isento de IR.", selo(d.poupanca));
    h += secaoTesouro(tes);
    var c = d.coleta || {};
    var velho = !c.ultima_ok || Date.now() - new Date(c.ultima_ok).getTime() > 36 * 3600 * 1000;
    h += secaoSaude(d.saude);
    h += '<div style="font-size:10.5px;color:' + (velho || c.falhas_24h ? "var(--warn)" : "var(--mut)") + ';text-align:center;margin-top:4px">' +
      (c.ultima_ok ? "Juros e inflação atualizados em " + quando(c.ultima_ok) : "Sem coleta ainda") +
      (c.falhas_24h ? " · ⚠️ " + c.falhas_24h + " falha(s) de coleta nas últimas 24h" : "") + (velho && c.ultima_ok ? " · ⚠️ dados podem estar desatualizados" : "") +
      "<br>Só informação, não é recomendação de investimento.</div>";
    body.innerHTML = h;
  }

  window.RFNind = { open: abrir, resumo: resumo };
})();
