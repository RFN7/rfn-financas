// Ficha da empresa (Fase 5.6): abre dentro da Watchlist (botão 📄 de cada ativo).
// Números e documentos: public.ficha_empresa (security invoker; só ativos da Watchlist do cofre), sem IA e sem custo.
// Pontos de atenção: edge function `assistente`, action "ficha" (IA, opinião conferida número a número no servidor).
// Se a IA falhar ou não conferir, o bloco some e o resto da ficha continua. Limitações aparecem sempre.
// Guardado só nesta aba (sessionStorage). Usa do painel: SB, cofre, RFN. Expõe window.RFNficha.
(function () {
  "use strict";
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var dma = function (d) { return d ? d.slice(8, 10) + "/" + d.slice(5, 7) + "/" + d.slice(0, 4) : ""; };
  var n2 = function (v) { return Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  var brl = function (v) { return v == null ? "—" : Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }); };
  var pct = function (v) { return v == null ? "—" : (v > 0 ? "+" : "") + n2(v) + "%"; };
  var cor = function (v) { return v == null ? "var(--mut)" : v < 0 ? "var(--neg)" : "var(--a1)"; };
  var grande = function (v) {
    if (v == null) return "—";
    var a = Math.abs(v), s = v < 0 ? "−" : "";
    if (a >= 1e9) return s + "R$ " + n2(a / 1e9) + " bi";
    if (a >= 1e6) return s + "R$ " + n2(a / 1e6) + " mi";
    return brl(v);
  };
  var TIPO = { "02": "Ação", "12": "FII", "14": "ETF" };
  var H = 'style="font-size:11px;font-weight:700;letter-spacing:.04em;color:var(--mut);margin:14px 0 6px"';

  function corpo() { return document.getElementById("watchBody"); }

  function caixa(rot, val, nota) {
    return '<div style="flex:1 1 30%;min-width:90px;background:var(--panel2);border-radius:10px;padding:8px 9px">' +
      '<div style="font-size:10.5px;color:var(--mut)">' + rot + '</div><div style="font-family:ui-monospace,monospace;font-size:13.5px;font-weight:700">' + val + "</div>" +
      (nota ? '<div style="font-size:9.5px;color:var(--mut)">' + nota + "</div>" : "") + "</div>";
  }

  function numeros(d) {
    var a = d.ativo || {}, f = a.fundamentos, b = d.balanco;
    if (!f) {
      return '<div ' + H + '>NÚMEROS</div><div style="font-size:12px;color:var(--mut);line-height:1.5">Sem balanço na CVM para este ativo. ' +
        (a.bdi === "12" || a.bdi === "14" ? "FIIs e ETFs não publicam esse tipo de balanço, por isso não há P/L, P/VP nem ROE." : "Não encontrei a empresa no cadastro da CVM.") + "</div>";
    }
    var na = "não se aplica a este balanço";
    var h = '<div ' + H + ">NÚMEROS · balanço anual de " + esc(f.exercicio.slice(0, 4)) + " · CVM</div>" +
      '<div style="display:flex;flex-wrap:wrap;gap:6px">' +
      caixa("P/L", f.lucro_negativo ? "prejuízo" : f.pl != null ? n2(f.pl) : "—", f.pl == null && !f.lucro_negativo && !f.acoes_conferidas ? "nº de ações não conferido" : "") +
      caixa("P/VP", f.pvp != null ? n2(f.pvp) : "—", f.pvp == null && !f.acoes_conferidas ? "nº de ações não conferido" : "") +
      caixa("ROE", f.roe_pct != null ? n2(f.roe_pct) + "%" : "—") +
      caixa("Margem líquida", f.margem_liquida_pct != null ? n2(f.margem_liquida_pct) + "%" : "—", f.margem_liquida_pct == null ? na : "") +
      caixa("Dív. líq./EBITDA", f.dl_ebitda != null ? n2(f.dl_ebitda) : "—", f.dl_ebitda == null ? na : "") +
      caixa("Lucro do ano", b ? grande(b.lucro_controladora) : "—", b && b.receita != null ? "receita " + grande(b.receita) : "") +
      "</div>";
    return h;
  }

  function documentos(d) {
    var docs = d.documentos || [];
    var h = '<div ' + H + ">DOCUMENTOS RECENTES · CVM e B3 · toque para abrir o original</div>";
    if (!docs.length) return h + '<div style="font-size:12px;color:var(--mut)">Nenhum documento oficial coletado para este ativo nos últimos 6 meses.</div>';
    return h + docs.map(function (x) {
      var t = esc(x.documento || x.categoria || "Documento");
      var link = /^https:\/\//.test(x.link || "") ? '<a href="' + esc(x.link) + '" target="_blank" rel="noopener noreferrer">' + t + "</a>" : t;
      return '<div style="display:flex;gap:8px;padding:6px 0;border-top:1px solid var(--bd);font-size:12px;line-height:1.4">' +
        '<span style="color:var(--mut);font-family:ui-monospace,monospace;flex:0 0 auto">' + esc(dma(x.data_documento).slice(0, 5)) + "</span><span>" + link + "</span></div>";
    }).join("");
  }

  var LIMITES = '<div ' + H + '>⚠️ LIMITAÇÕES</div><div style="font-size:11px;color:var(--mut);line-height:1.55">' +
    "Múltiplos do último balanço <b>anual</b> (não trimestral), com o preço de fechamento do pregão mais recente coletado (não é tempo real). " +
    "Documentos oficiais dos últimos 6 meses; pode haver publicação mais nova ainda não coletada. Variações não incluem dividendos. " +
    "Os pontos de atenção são opinião escrita pela IA a partir destes números. <b>Nada aqui é recomendação de compra, venda ou manutenção.</b></div>";

  async function pontos(ticker, chave) {
    var box = document.getElementById("fichaIA");
    if (!box) return;
    var r = null;
    try { var c = sessionStorage.getItem(chave); if (c) r = JSON.parse(c); } catch (e) {}
    if (!r) {
      try {
        var resp = await RFN.fetch(SB + "/functions/v1/assistente", { method: "POST", body: JSON.stringify({ action: "ficha", cofre: cofre, ticker: ticker }) });
        r = await resp.json().catch(function () { return {}; });
        if (!resp.ok || !r.ok) throw new Error(r.codigo === "teto" ? "Limite de gasto do assistente neste mês atingido." : (r.error || "não foi possível escrever agora"));
        if (r.validado) { try { sessionStorage.setItem(chave, JSON.stringify(r)); } catch (e) {} }
      } catch (e) {
        if (document.getElementById("fichaIA") === box) box.innerHTML = '<div style="font-size:11.5px;color:var(--mut)">' + esc(String(e.message || e).replace(/^./, function (c) { return c.toUpperCase(); })) + " Os números acima são os da Watchlist.</div>";
        return;
      }
    }
    if (document.getElementById("fichaIA") !== box) return; // o usuário já saiu da ficha
    if (r.validado && r.pontos && r.pontos.length) {
      box.innerHTML = '<ul style="margin:0;padding-left:18px;font-size:12.5px;line-height:1.55">' + r.pontos.map(function (p) { return "<li>" + esc(p) + "</li>"; }).join("") + "</ul>" +
        '<div style="font-size:10.5px;color:var(--mut);margin-top:4px">✓ números conferidos · opinião da IA, não é recomendação</div>';
    } else {
      box.innerHTML = '<div style="font-size:11.5px;color:var(--mut)">Os pontos de atenção não passaram na conferência dos números e foram descartados. Os números acima são os da Watchlist.</div>';
    }
  }

  async function abrir(ticker, voltar) {
    var body = corpo();
    if (!body) return;
    body.innerHTML = '<div style="color:var(--mut);font-size:12.5px;text-align:center;padding:20px 0">Carregando a ficha de ' + esc(ticker) + "…</div>";
    var d;
    try {
      var r = await RFN.fetch(SB + "/rest/v1/rpc/ficha_empresa", { method: "POST", body: JSON.stringify({ p_cofre: cofre, p_ticker: ticker }) });
      var t = await r.text();
      if (!r.ok) {
        var m = ""; try { m = JSON.parse(t).message || ""; } catch (e) {}
        throw new Error(/fora da watchlist/.test(m) ? "Este ativo não está mais na Watchlist." : /sem acesso/.test(m) ? "Sem acesso a este cofre." : "Falha (HTTP " + r.status + ")");
      }
      d = JSON.parse(t);
    } catch (e) {
      body.innerHTML = '<button class="gbtn" id="fichaVoltar" style="flex:0;padding:6px 10px">← Watchlist</button><div style="color:var(--neg);font-size:12.5px;text-align:center;padding:20px 0">Não consegui abrir a ficha. ' + esc(e.message) + "</div>";
      body.querySelector("#fichaVoltar").onclick = voltar;
      return;
    }
    var a = d.ativo || {};
    var nome = (a.fundamentos && a.fundamentos.empresa) || a.nome || "";
    var h = '<button class="gbtn" id="fichaVoltar" style="flex:0;padding:6px 10px">← Watchlist</button>' +
      '<div style="margin-top:10px"><b style="font-size:16px">📄 ' + esc(ticker) + '</b> <small style="color:var(--mut)">' + esc(TIPO[a.bdi] || "") + "</small>" +
      '<div style="font-size:11.5px;color:var(--mut)">' + esc(nome) + "</div></div>" +
      '<div style="display:flex;align-items:baseline;gap:10px;margin-top:8px;font-family:ui-monospace,monospace"><b style="font-size:18px">' + brl(a.fechamento) + "</b>" +
      '<span style="font-size:11.5px;color:' + cor(a.var_dia_pct) + '">' + pct(a.var_dia_pct) + ' <span style="color:var(--mut)">dia</span></span>' +
      (a.var_30d_pct != null ? '<span style="font-size:11.5px;color:' + cor(a.var_30d_pct) + '">' + pct(a.var_30d_pct) + ' <span style="color:var(--mut)">30d</span></span>' : "") + "</div>" +
      '<div style="font-size:10.5px;color:var(--mut)">' + (a.data ? "Fechamento de " + esc(dma(a.data)) + " · " : "Sem cotação recente · ") + esc(d.fonte_cotacao || "B3") + "</div>" +
      numeros(d) + documentos(d) +
      '<div ' + H + '>💬 PONTOS DE ATENÇÃO · opinião da IA, não é recomendação</div><div id="fichaIA" style="font-size:12px;color:var(--mut)">✍️ Escrevendo os pontos de atenção…</div>' +
      LIMITES;
    body.innerHTML = h;
    body.querySelector("#fichaVoltar").onclick = voltar;
    pontos(ticker, "rfn.ficha." + cofre + "." + ticker + "." + (a.data || "") + "." + (d.documentos || []).length);
  }

  window.RFNficha = { open: abrir };
})();
