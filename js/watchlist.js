// Watchlist (Fase 4.5): ações, FIIs e ETFs que o cofre quer acompanhar, com o fechamento oficial da B3.
// Dados: watchlist_listar / watchlist_adicionar / watchlist_remover (security invoker; só membros do cofre).
// Só acompanhamento: o app nunca compra, vende ou dá ordem. Usa do painel: SB, cofre, RFN, toast. Expõe window.RFNwatch.
(function () {
  "use strict";
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var dma = function (d) { return d ? d.slice(8, 10) + "/" + d.slice(5, 7) + "/" + d.slice(0, 4) : ""; };
  var brl = function (v) { return v == null ? "—" : Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }); };
  var pct = function (v) { return v == null ? "—" : (v > 0 ? "+" : "") + Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "%"; };
  var cor = function (v) { return v == null ? "var(--mut)" : v < 0 ? "var(--neg)" : "var(--a1)"; };
  var TIPO = { "02": "Ação", "12": "FII", "14": "ETF" };
  var n2 = function (v) { return Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };

  // Fase 4.6: indicadores do último balanço anual (CVM). P/L e P/VP usam o fechamento do dia.
  function fundamentos(f) {
    if (!f) return "";
    var partes = [];
    if (f.lucro_negativo) partes.push("P/L: prejuízo");
    else if (f.pl != null) partes.push("P/L " + n2(f.pl));
    if (f.pvp != null) partes.push("P/VP " + n2(f.pvp));
    if (f.roe_pct != null) partes.push("ROE " + n2(f.roe_pct) + "%");
    if (f.margem_liquida_pct != null) partes.push("Margem " + n2(f.margem_liquida_pct) + "%");
    if (f.dl_ebitda != null) partes.push("Dív.líq/EBITDA " + n2(f.dl_ebitda));
    if (!partes.length) return "";
    return '<div style="font-size:11px;margin-top:4px;line-height:1.5">' + partes.join(" · ") + "</div>" +
      '<div style="font-size:10px;color:var(--mut)">Balanço ' + f.exercicio.slice(0, 4) + " (CVM, " + esc(f.demonstracao) + ")" +
      (f.acoes_conferidas ? "" : " · P/L e P/VP não calculados: nº de ações não conferido") + "</div>";
  }

  var ov = document.createElement("div");
  ov.className = "modal"; ov.id = "watchSheet";
  ov.innerHTML = '<div class="sheet" style="max-width:440px"><div class="sheet-h"><span>📈 Watchlist</span><button id="watchClose" aria-label="Fechar">✕</button></div><div id="watchBody"></div></div>';
  document.body.appendChild(ov);
  var body = ov.querySelector("#watchBody");
  ov.querySelector("#watchClose").onclick = function () { ov.classList.remove("show"); };
  ov.addEventListener("click", function (ev) { if (ev.target === ov) ov.classList.remove("show"); });

  async function rpc(fn, args) {
    var r = await RFN.fetch(SB + "/rest/v1/rpc/" + fn, { method: "POST", body: JSON.stringify(args) });
    var t = await r.text();
    if (!r.ok) {
      var m = ""; try { m = JSON.parse(t).message || ""; } catch (e) {}
      if (/nao encontrado na B3/.test(m)) m = "Código não encontrado nos pregões recentes da B3.";
      else if (/limite de 50/.test(m)) m = "A watchlist já tem 50 ativos.";
      else if (/sem acesso/.test(m)) m = "Sem permissão para editar este cofre.";
      throw new Error(m || "Falha (HTTP " + r.status + ")");
    }
    return t ? JSON.parse(t) : null;
  }

  function msg(html, c) { body.innerHTML = '<div style="color:' + (c || "var(--mut)") + ';font-size:12.5px;text-align:center;padding:20px 0">' + html + "</div>"; }

  async function abrir() {
    ov.classList.add("show");
    msg("Carregando…");
    try { desenhar(await rpc("watchlist_listar", { p_cofre: cofre })); }
    catch (e) { msg("Não consegui carregar. " + esc(e.message), "var(--neg)"); }
  }

  function desenhar(d) {
    var h = "";
    if (d.pode_editar) {
      h += '<div style="display:flex;gap:8px;margin-bottom:10px"><input class="inp" id="wTicker" maxlength="12" placeholder="Código: PETR4, MXRF11, BOVA11" style="flex:1;text-transform:uppercase" autocomplete="off">' +
        '<button class="gbtn save2" id="wAdd" style="flex:0;padding:8px 14px">Adicionar</button></div>';
    }
    if (!d.itens.length) {
      h += '<div style="text-align:center;padding:14px 4px;font-size:12.5px;color:var(--mut);line-height:1.5">Nenhum ativo ainda. Adicione o código de uma ação, FII ou ETF para acompanhar o preço de fechamento da B3.</div>';
    }
    h += d.itens.map(function (x) {
      return '<div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-top:1px solid var(--bd)">' +
        '<div style="flex:1;min-width:0"><b style="font-size:13.5px">' + esc(x.ticker) + '</b> <small style="color:var(--mut)">' + esc(TIPO[x.bdi] || "") + "</small>" +
        '<div style="font-size:11px;color:var(--mut);margin-top:2px">' + esc(x.nome || "") + (x.data ? " · fechamento de " + dma(x.data).slice(0, 5) : " · sem cotação recente") +
        (x.minima != null ? "<br>Dia: " + brl(x.minima) + " a " + brl(x.maxima) : "") + "</div>" + fundamentos(x.fundamentos) + "</div>" +
        '<div style="text-align:right;font-family:ui-monospace,monospace"><b style="font-size:13.5px">' + brl(x.fechamento) + "</b>" +
        '<div style="font-size:11px;color:' + cor(x.var_dia_pct) + '">' + pct(x.var_dia_pct) + ' <span style="color:var(--mut)">dia</span></div>' +
        '<div style="font-size:11px;color:' + cor(x.var_30d_pct) + '">' + (x.var_30d_pct == null ? "" : pct(x.var_30d_pct) + ' <span style="color:var(--mut)">30d</span>') + "</div></div>" +
        (d.pode_editar ? '<button class="gbtn" data-rm="' + esc(x.ticker) + '" aria-label="Remover ' + esc(x.ticker) + '" style="padding:6px 9px;flex:0">✕</button>' : "") + "</div>";
    }).join("");
    h += '<div style="font-size:10.5px;color:var(--mut);text-align:center;margin-top:10px;line-height:1.5">Fonte: ' + esc(d.fonte) +
      (d.ultimo_pregao ? " · último pregão coletado: " + dma(d.ultimo_pregao) : "") +
      ". Preço de fechamento, não em tempo real; variação não inclui dividendos." +
      (d.itens.some(function (x) { return x.fundamentos; }) ? '<details style="margin-top:6px;text-align:left"><summary style="cursor:pointer;text-align:center">O que são os indicadores?</summary>' +
        "<b>P/L</b>: preço ÷ lucro por ação do último balanço anual (quantos anos de lucro o preço paga). " +
        "<b>P/VP</b>: preço ÷ patrimônio por ação. <b>ROE</b>: lucro ÷ patrimônio. <b>Margem</b>: lucro ÷ receita. " +
        "<b>Dív.líq/EBITDA</b>: dívida menos caixa, dividida pela geração de caixa operacional (negativo = mais caixa que dívida). " +
        "Bancos e seguradoras usam outro modelo de balanço: margem e dívida não se aplicam. Fonte: " + esc(d.fonte_fundamentos || "CVM") + ".</details>" : "") +
      "<br>Só acompanhamento, não é recomendação de investimento.</div>";
    body.innerHTML = h;
    var inp = body.querySelector("#wTicker");
    if (inp) {
      var add = async function () {
        var t = inp.value.trim().toUpperCase();
        if (!/^[A-Z0-9]{4,12}$/.test(t)) { toast("Digite um código como PETR4 ou MXRF11"); return; }
        var b = body.querySelector("#wAdd"); b.disabled = true;
        try { await rpc("watchlist_adicionar", { p_cofre: cofre, p_ticker: t }); toast("✅ " + t + " adicionado"); desenhar(await rpc("watchlist_listar", { p_cofre: cofre })); }
        catch (e) { b.disabled = false; toast("⚠️ " + e.message); }
      };
      body.querySelector("#wAdd").onclick = add;
      inp.onkeydown = function (ev) { if (ev.key === "Enter") add(); };
    }
    body.querySelectorAll("[data-rm]").forEach(function (b) {
      b.onclick = async function () {
        try { await rpc("watchlist_remover", { p_cofre: cofre, p_ticker: b.dataset.rm }); desenhar(await rpc("watchlist_listar", { p_cofre: cofre })); }
        catch (e) { toast("⚠️ " + e.message); }
      };
    });
  }

  window.RFNwatch = { open: abrir };
})();
